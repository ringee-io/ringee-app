import { Injectable, NotFoundException } from "@nestjs/common";
import {
  DNCEntryRepository,
  DNCOwnerScope,
  DNCCreateInput,
  DNCEntry,
  Prisma,
} from "@ringee/database";
import { CustomIntegrationOutboundService } from "../custom-integrations/custom-integration-outbound.service";
import { buildDncEventData } from "../custom-integrations/custom-integration-event-builders";
import {
  PHONE_TIMEZONES,
  resolvePhoneTimezone,
  type PhoneTimezoneReason,
} from "@ringee/platform";
import {
  isWithinCallingWindow,
  zonedClock,
} from "../reminders/reminder-call-schedule";

export interface CampaignCallingWindow {
  timezone: string;
  workStartMin: number;
  workEndMin: number;
  workDays: number[];
  respectLeadTimezone?: boolean;
}

export interface LeadCallingEligibility {
  eligible: boolean;
  timezone: string | null;
  reason: PhoneTimezoneReason | "outside_lead_calling_window" | null;
}

/** The same hours/days, evaluated in the destination's estimated IANA zone. */
export function evaluateLeadCallingWindow(
  campaign: CampaignCallingWindow,
  phoneNumber: string,
  now = new Date(),
): LeadCallingEligibility {
  const resolved = resolvePhoneTimezone(phoneNumber);
  if (!resolved.timezone)
    return { eligible: false, timezone: null, reason: resolved.reason };
  const eligible = isWithinCallingWindow(
    now,
    {
      startMinute: campaign.workStartMin,
      endMinute: campaign.workEndMin,
      days: campaign.workDays,
    },
    resolved.timezone,
  );
  return {
    eligible,
    timezone: resolved.timezone,
    reason: eligible ? null : "outside_lead_calling_window",
  };
}

const openZonesCache = new Map<string, { minute: number; zones: string[] }>();
let clockMinute = -1;
const zoneClocks = new Map<string, ReturnType<typeof zonedClock>>();

/**
 * Eligibility is a service decision; the repository only filters by these
 * zones inside its existing atomic claim. No per-lead retry dates are changed.
 * Minute-granularity schedules share a bounded cache across campaigns/ticks.
 */
export function eligibleLeadTimezones(
  campaign: CampaignCallingWindow,
  now = new Date(),
): string[] {
  const key = JSON.stringify([
    campaign.workStartMin,
    campaign.workEndMin,
    campaign.workDays,
  ]);
  const minute = Math.floor(now.getTime() / 60_000);
  const cached = openZonesCache.get(key);
  if (cached?.minute === minute) return cached.zones;
  if (clockMinute !== minute) {
    zoneClocks.clear();
    clockMinute = minute;
  }
  const zones = PHONE_TIMEZONES.filter((timezone) => {
    let clock = zoneClocks.get(timezone);
    if (!clock) {
      clock = zonedClock(now, timezone);
      zoneClocks.set(timezone, clock);
    }
    return (
      campaign.workDays.includes(clock.weekday) &&
      clock.minute >= campaign.workStartMin &&
      clock.minute < campaign.workEndMin
    );
  });
  if (openZonesCache.size >= 256)
    openZonesCache.delete(openZonesCache.keys().next().value!);
  openZonesCache.set(key, { minute, zones });
  return zones;
}

@Injectable()
export class ComplianceService {
  constructor(
    private readonly dncRepo: DNCEntryRepository,
    private readonly customIntegrationOutbound: CustomIntegrationOutboundService,
  ) {}

  /**
   * Check whether a phone number is on the caller's applicable DNC list.
   * The owner scope decides which list — personal lists and org lists are
   * never queried together. A freelancer placing a call only consults their
   * personal DNC; an org member only consults the org DNC.
   */
  async isOnDNC(owner: DNCOwnerScope, phoneNumber: string): Promise<boolean> {
    return this.dncRepo.isOnDNC(owner, phoneNumber);
  }

  /**
   * Same scope rules as `isOnDNC`, but the list is searched for the complete
   * number however its entries spell it (`DNCEntryRepository.isListedInAnySpelling`).
   * The campaign dialer asks with the E.164 form of a lead stored another way.
   */
  async isOnDNCInAnySpelling(
    owner: DNCOwnerScope,
    e164: string,
  ): Promise<boolean> {
    return this.dncRepo.isListedInAnySpelling(owner, e164);
  }

  /**
   * Same scope rules as `isOnDNC` but returns the matching entry so callers
   * can show the reason / source / addedAt to the user.
   */
  async findOnDNC(owner: DNCOwnerScope, phoneNumber: string) {
    return this.dncRepo.findByPhone(owner, phoneNumber);
  }

  async addToDNC(data: DNCCreateInput, tx?: Prisma.TransactionClient) {
    const entry = tx
      ? await this.dncRepo.createOnce(data, tx)
      : await this.dncRepo.create(data);
    // A transaction caller publishes only after the outcome and DNC commit.
    if (!tx) this.publishDncCreated(entry);
    return entry;
  }

  publishDncCreated(entry: DNCEntry) {
    void this.customIntegrationOutbound.enqueue(this.dncCreatedEvent(entry));
  }

  private dncCreatedEvent(entry: DNCEntry) {
    return {
      ctx: {
        userId: entry.userId,
        organizationId: entry.organizationId ?? null,
      },
      eventEnum: "dnc_created" as const,
      subjectId: entry.id,
      data: buildDncEventData(entry),
    };
  }

  private async insertDNCEntries(entries: DNCCreateInput[]) {
    const added = await this.dncRepo.createManyAndReturn(entries);
    await this.customIntegrationOutbound.enqueueBatch(
      added.map((entry) => this.dncCreatedEvent(entry)),
    );
    return added;
  }

  async bulkAddToDNC(entries: DNCCreateInput[]) {
    return (await this.insertDNCEntries(entries)).length;
  }

  /** Uses the same atomic insert for one number or a batch of numbers. */
  async addNumbersToDNC(
    owner: { userId: string; organizationId?: string | null },
    input: { phoneNumbers: string[]; reason?: string },
    source: "api" | "mcp",
  ) {
    const { phoneNumbers, reason } = input;
    const entries = await this.insertDNCEntries(
      phoneNumbers.map((phoneNumber) => ({
        phoneNumber,
        reason,
        source,
        userId: owner.userId,
        organizationId: owner.organizationId ?? null,
        addedByUserId: owner.userId,
      })),
    );
    return {
      ok: true,
      added: entries.length,
      duplicates: phoneNumbers.length - entries.length,
      ...(phoneNumbers.length === 1
        ? entries[0]
          ? { entryId: entries[0].id }
          : { alreadyListed: true }
        : {}),
      phoneNumbers:
        entries.length === 1 && phoneNumbers.length === 1
          ? [entries[0].phoneNumber]
          : phoneNumbers,
    };
  }

  async removeFromDNCByPhone(owner: DNCOwnerScope, phoneNumber: string) {
    return this.dncRepo.deleteByPhone(owner, phoneNumber);
  }

  async listDNC(
    owner: DNCOwnerScope,
    options?: { search?: string; page?: number; limit?: number },
  ) {
    return this.dncRepo.listForOwner(owner, options);
  }

  /** Removes one entry of the owner's own DNC list. */
  async deleteDNCById(owner: DNCOwnerScope, id: string) {
    const entry = await this.dncRepo.findByIdForOwner(owner, id);
    if (!entry) throw new NotFoundException("DNC entry not found");
    return this.dncRepo.delete(entry.id);
  }

  /**
   * Check if the current time is within the campaign's allowed calling window.
   */
  isWithinCallingWindow(
    campaign: {
      timezone: string;
      workStartMin: number;
      workEndMin: number;
      workDays: number[];
    },
    now = new Date(),
  ): boolean {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: campaign.timezone,
      hour: "numeric",
      minute: "numeric",
      hour12: false,
      weekday: "short",
    });

    const parts = formatter.formatToParts(now);
    const hour = parseInt(
      parts.find((p) => p.type === "hour")?.value ?? "0",
      10,
    );
    const minute = parseInt(
      parts.find((p) => p.type === "minute")?.value ?? "0",
      10,
    );
    const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";

    const dayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    const currentDay = dayMap[weekday] ?? 0;
    const currentMin = hour * 60 + minute;

    if (!campaign.workDays.includes(currentDay)) {
      return false;
    }

    return (
      currentMin >= campaign.workStartMin && currentMin < campaign.workEndMin
    );
  }
}
