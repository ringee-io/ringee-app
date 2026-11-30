import { Injectable, Logger } from "@nestjs/common";
import {
  CampaignLeadRepository,
  CampaignLeadWithFullContact,
} from "@ringee/database";
import { PHONE_TIMEZONE_RESOLUTION_VERSION } from "@ringee/platform";
import {
  eligibleLeadTimezones,
  evaluateLeadCallingWindow,
  type CampaignCallingWindow,
} from "./compliance.service";

// Resolve an unclassified queue in bounded chunks, yielding to other campaigns
// and ticks. Cached out-of-hours/unresolved leads are excluded by the claim.
export const MAX_CAMPAIGN_TIMEZONE_RESOLUTIONS_PER_TICK = 25;
export interface LeadTimezoneResolutionBudget {
  remaining: number;
  cachedEligibleExhaustedMinute?: number;
}

@Injectable()
export class LeadQueueService {
  private readonly logger = new Logger(LeadQueueService.name);
  private readonly localQueueWait = new Map<
    string,
    { key: string; until: number }
  >();

  constructor(private readonly campaignLeadRepo: CampaignLeadRepository) {}

  /**
   * Select and atomically lock the next eligible lead for a campaign.
   * Uses SELECT FOR UPDATE SKIP LOCKED to prevent double-assignment.
   */
  async selectAndLockNext(
    campaignId: string,
    agentSessionId: string,
    maxAttempts: number,
    organizationId: string,
    schedule?: CampaignCallingWindow,
    budget: LeadTimezoneResolutionBudget = {
      remaining: MAX_CAMPAIGN_TIMEZONE_RESOLUTIONS_PER_TICK,
    },
  ): Promise<CampaignLeadWithFullContact | "lead_local_schedule" | null> {
    let blockedByLocalSchedule = false;
    if (
      schedule?.respectLeadTimezone &&
      budget.remaining <= 0 &&
      budget.cachedEligibleExhaustedMinute === Math.floor(Date.now() / 60_000)
    )
      return null;
    const key = JSON.stringify([maxAttempts, schedule]);
    const wait = this.localQueueWait.get(campaignId);
    if (
      schedule?.respectLeadTimezone &&
      wait?.key === key &&
      wait.until > Date.now()
    )
      return null;
    for (
      let index = 0;
      index <
      (schedule?.respectLeadTimezone
        ? MAX_CAMPAIGN_TIMEZONE_RESOLUTIONS_PER_TICK + 1
        : 1);
      index++
    ) {
      const eligibilityAt = new Date();
      // Prefer the indexed cached path before scanning for changed/unclassified
      // destinations. Closed high-priority rows cannot hide ready cached leads.
      const resolveUnclassified = budget.remaining > 0 && index > 0;
      const lead = await this.campaignLeadRepo.lockNextLead(
        campaignId,
        agentSessionId,
        maxAttempts,
        organizationId,
        schedule?.respectLeadTimezone
          ? {
              version: PHONE_TIMEZONE_RESOLUTION_VERSION,
              eligibleTimezones: eligibleLeadTimezones(schedule, eligibilityAt),
              resolveUnclassified,
            }
          : undefined,
      );
      if (!lead) {
        if (schedule?.respectLeadTimezone && !resolveUnclassified)
          budget.cachedEligibleExhaustedMinute = Math.floor(
            eligibilityAt.getTime() / 60_000,
          );
        if (
          schedule?.respectLeadTimezone &&
          !resolveUnclassified &&
          budget.remaining > 0 &&
          index === 0
        )
          continue;
        if (schedule?.respectLeadTimezone && resolveUnclassified) {
          const now = Date.now();
          if (this.localQueueWait.size >= 1000)
            this.localQueueWait.delete(
              this.localQueueWait.keys().next().value!,
            );
          // Reuse the API poller. Wake on the next minute boundary (windows are
          // minute-granularity), with at most 5s latency for changed/new phones.
          const until = Math.min(
            eligibilityAt.getTime() + 5_000,
            (Math.floor(eligibilityAt.getTime() / 60_000) + 1) * 60_000,
          );
          if (until > now)
            this.localQueueWait.set(campaignId, {
              key,
              until,
            });
        }
        return blockedByLocalSchedule ? "lead_local_schedule" : null;
      }
      if (schedule?.respectLeadTimezone) {
        const eligibility = evaluateLeadCallingWindow(
          schedule,
          lead.contact.phoneNumber,
        );
        let current = true;
        try {
          if (
            lead.phoneTimezoneVersion !== PHONE_TIMEZONE_RESOLUTION_VERSION ||
            lead.phoneTimezonePhone !== lead.contact.phoneNumber
          ) {
            budget.remaining -= 1;
            current = await this.campaignLeadRepo.cachePhoneTimezone(
              lead,
              lead.contact.phoneNumber,
              eligibility.timezone,
              PHONE_TIMEZONE_RESOLUTION_VERSION,
            );
            // A retry can become due while the last classification awaits I/O.
            // Let the next agent refresh the cached-only path after that work.
            if (budget.remaining === 0)
              delete budget.cachedEligibleExhaustedMinute;
          }
        } catch (error) {
          await this.releaseLead(lead.id, {
            lockedBy: agentSessionId,
            lockedAt: lead.lockedAt,
          });
          throw error;
        }
        const eligible = evaluateLeadCallingWindow(
          schedule,
          lead.contact.phoneNumber,
        ).eligible;
        if (!current || !eligible) {
          if (current && !eligible) blockedByLocalSchedule = true;
          await this.releaseLead(lead.id, {
            lockedBy: agentSessionId,
            lockedAt: lead.lockedAt,
          });
          continue;
        }
      }
      this.logger.debug(
        `Locked lead ${lead.id} in campaign ${campaignId} for session ${agentSessionId}`,
      );
      return lead;
    }
    return blockedByLocalSchedule ? "lead_local_schedule" : null;
  }

  /**
   * Get a lead by ID with contact info.
   */
  async getLeadById(id: string) {
    return this.campaignLeadRepo.findByIdWithContact(id);
  }

  /**
   * Release a locked lead back to the queue (see
   * `CampaignLeadRepository.releaseLock` for the options).
   */
  async releaseLead(
    leadId: string,
    options: {
      lockedBy?: string;
      lockedAt?: Date | null;
      nextCallAt?: Date;
    } = {},
  ): Promise<void> {
    await this.campaignLeadRepo.releaseLock(leadId, options);
    this.logger.debug(`Released lead ${leadId} back to queue`);
  }

  /**
   * Queue all pending leads when a campaign starts.
   */
  async queueAllPending(campaignId: string): Promise<number> {
    const count = await this.campaignLeadRepo.queueAllPending(campaignId);
    this.logger.log(`Queued ${count} leads for campaign ${campaignId}`);
    return count;
  }
}
