import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { CampaignLead, CampaignLeadStatus, Prisma } from "@prisma/client";
import {
  unconfirmedDialSql,
  assertCampaignAttemptAssignment,
  type CampaignAttemptAssignment,
} from "./call-attempt.repository";

export async function releaseCampaignLeadLock(
  tx: Prisma.TransactionClient,
  id: string,
  options: {
    lockedBy?: string;
    lockedAt?: Date | null;
    nextCallAt?: Date;
  } = {},
): Promise<number> {
  const result = await tx.campaignLead.updateMany({
    where: {
      id,
      status: { in: ["locked", "dialing", "in_call", "wrap_up"] },
      ...(options.lockedBy ? { lockedBy: options.lockedBy } : {}),
      ...(options.lockedAt !== undefined ? { lockedAt: options.lockedAt } : {}),
    },
    data: {
      status: "queued",
      lockedBy: null,
      lockedAt: null,
      ...(options.nextCallAt ? { nextCallAt: options.nextCallAt } : {}),
    },
  });
  return result.count;
}

/** Enough contact to render a row in the campaign's lead table. */
export interface CampaignLeadContactSummary {
  id: string;
  name: string | null;
  phoneNumber: string;
  email: string | null;
  company: string | null;
  jobTitle: string | null;
  locationRegion: string | null;
  websiteUrl: string | null;
  linkedinUrl: string | null;
  revenue: string | null;
  companySize: string | null;
  affiliations: Array<{
    isPrimary: boolean;
    company: { linkedinUrl: string | null };
  }>;
}

export interface CampaignLeadWithContact extends CampaignLead {
  contact: CampaignLeadContactSummary;
}

/**
 * How the lead's most recent attempt ended — what the lead table shows as
 * "last outcome", with the call it came from so the row can open it.
 */
export interface CampaignLeadLastAttempt {
  attemptNumber: number;
  dispositionCode: string | null;
  callId: string | null;
  initiatedAt: Date;
  endedAt: Date | null;
}

export interface CampaignLeadListItem extends CampaignLeadWithContact {
  lastAttempt: CampaignLeadLastAttempt | null;
}

/**
 * The whole briefing an agent gets with the lead they are about to call.
 *
 * Deliberately more than "enough to place the call": whoever picks up expects
 * the person calling them to already know who they are, and an agent who has
 * to leave the dialer to look the company up is an agent who lost the opening.
 * Long-form `summary` and the arbitrary `customFields` bag are here for the
 * same reason — they are where an enriched or imported lead keeps everything
 * that has no column of its own. The campaign's lead *table* keeps the narrow
 * shape above; this one is paid for once, per call.
 */
export interface CampaignLeadContact extends CampaignLeadContactSummary {
  firstName: string | null;
  lastName: string | null;

  // Role
  seniority: string | null;
  department: string | null;
  headline: string | null;
  summary: string | null;
  linkedinUrl: string | null;

  // Where they are — `locationRegion` is the state / province
  locationCity: string | null;
  locationCountry: string | null;
  timezone: string | null;

  // Where they stand
  status: string | null;
  lifecycleStage: string | null;
  score: number | null;
  source: string | null;
  lastCallAt: Date | null;
  customFields: Prisma.JsonValue | null;
}

export interface CampaignLeadWithFullContact extends CampaignLead {
  contact: CampaignLeadContact;
}

/** Service-computed eligibility, applied while taking the existing lead lock. */
export interface LeadTimezoneSelection {
  version: string;
  eligibleTimezones: readonly string[];
  /** False once the campaign's resolution budget for this tick is exhausted. */
  resolveUnclassified?: boolean;
}

/** One definition of {@link CampaignLeadContactSummary}, several queries. */
const LEAD_CONTACT_SUMMARY_SELECT = {
  id: true,
  name: true,
  phoneNumber: true,
  email: true,
  company: true,
  jobTitle: true,
  locationRegion: true,
  websiteUrl: true,
  linkedinUrl: true,
  revenue: true,
  companySize: true,
  affiliations: {
    orderBy: { isPrimary: "desc" },
    take: 1,
    select: {
      isPrimary: true,
      company: { select: { linkedinUrl: true } },
    },
  },
} as const;

/** One definition of {@link CampaignLeadContact}, both dialer queries. */
const LEAD_CONTACT_FULL_SELECT = {
  ...LEAD_CONTACT_SUMMARY_SELECT,
  firstName: true,
  lastName: true,
  seniority: true,
  department: true,
  headline: true,
  summary: true,
  locationCity: true,
  locationCountry: true,
  timezone: true,
  status: true,
  lifecycleStage: true,
  score: true,
  source: true,
  lastCallAt: true,
  customFields: true,
} as const;

@Injectable()
export class CampaignLeadRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: {
    campaignId: string;
    contactId: string;
    userId?: string;
    metadata?: Prisma.JsonValue;
  }): Promise<CampaignLead> {
    return this.prisma.campaignLead.create({
      data: {
        campaign: { connect: { id: data.campaignId } },
        contact: { connect: { id: data.contactId } },
        user: data.userId ? { connect: { id: data.userId } } : undefined,
        metadata: data.metadata ?? Prisma.DbNull,
      },
    });
  }

  async createMany(
    campaignId: string,
    leads: Array<{ contactId: string; metadata?: Prisma.JsonValue }>,
  ): Promise<number> {
    const result = await this.prisma.campaignLead.createMany({
      data: leads.map((lead) => ({
        campaignId,
        contactId: lead.contactId,
        metadata: lead.metadata ?? Prisma.DbNull,
      })),
      skipDuplicates: true,
    });
    return result.count;
  }

  async findByIdWithContact(
    id: string,
    campaignId?: string,
  ): Promise<CampaignLeadWithFullContact | null> {
    const lead = await this.prisma.campaignLead.findUnique({
      where: { id, campaignId },
      include: {
        contact: { select: LEAD_CONTACT_FULL_SELECT },
      },
    });
    return lead as CampaignLeadWithFullContact | null;
  }

  async findByCampaign(
    campaignId: string,
    options?: {
      page?: number;
      limit?: number;
      status?: string;
      /** Free-text match against the contact's name or e-mail. */
      search?: string;
      /** Campaign-scoped `Disposition.code` recorded on one of the attempts. */
      dispositionCode?: string;
    },
  ): Promise<{
    data: CampaignLeadListItem[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const {
      page = 1,
      limit = 20,
      status,
      search,
      dispositionCode,
    } = options || {};

    // Filter by the real CampaignLeadStatus enum column so it matches the
    // status badges shown in the UI. Legacy aggregate aliases ("called" /
    // "dead") are kept for backwards compatibility with older callers.
    let statusFilter: Prisma.CampaignLeadWhereInput = {};
    if (status === "called") {
      statusFilter = { attempts: { gt: 0 }, deadAt: null };
    } else if (status === "dead") {
      statusFilter = { deadAt: { not: null } };
    } else if (
      status &&
      (Object.values(CampaignLeadStatus) as string[]).includes(status)
    ) {
      statusFilter = { status: status as CampaignLeadStatus };
    }

    const where: Prisma.CampaignLeadWhereInput = {
      campaignId,
      ...statusFilter,
      ...(search
        ? {
            contact: {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            },
          }
        : {}),
      // A disposition is recorded on the attempt, not on the lead, so this
      // matches every lead dispositioned this way at least once — a lead
      // retried into a different outcome still answers its earlier code.
      ...(dispositionCode
        ? { callAttempts: { some: { dispositionCode } } }
        : {}),
    };

    const total = await this.prisma.campaignLead.count({ where });

    const rows = await this.prisma.campaignLead.findMany({
      where,
      include: {
        contact: { select: LEAD_CONTACT_SUMMARY_SELECT },
        callAttempts: {
          select: {
            attemptNumber: true,
            dispositionCode: true,
            callId: true,
            initiatedAt: true,
            endedAt: true,
          },
          orderBy: { attemptNumber: "desc" },
          take: 1,
        },
      },
      orderBy: [{ nextCallAt: "asc" }, { createdAt: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
    });

    const data = rows.map(({ callAttempts, ...lead }) => ({
      ...lead,
      lastAttempt: callAttempts[0] ?? null,
    }));

    return {
      data: data as CampaignLeadListItem[],
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Hard-delete a single campaign lead. Cascades to its CallAttempt and
   * CallbackTask rows (onDelete: Cascade in the schema). The underlying
   * Contact is left untouched — this only removes campaign membership.
   */
  async deleteById(id: string): Promise<void> {
    await this.prisma.campaignLead.delete({ where: { id } });
  }

  async findExistingContactIds(
    campaignId: string,
    contactIds: string[],
  ): Promise<string[]> {
    const existing = await this.prisma.campaignLead.findMany({
      where: {
        campaignId,
        contactId: { in: contactIds },
      },
      select: { contactId: true },
    });
    return existing.map((l) => l.contactId);
  }

  async updateAttempt(
    id: string,
    data: {
      attempts?: number;
      lastCallAt?: Date;
      nextCallAt?: Date | null;
      deadAt?: Date | null;
    },
  ): Promise<CampaignLead> {
    return this.prisma.campaignLead.update({
      where: { id },
      data,
    });
  }

  async incrementAttempt(id: string): Promise<CampaignLead> {
    return this.prisma.campaignLead.update({
      where: { id },
      data: {
        attempts: { increment: 1 },
        lastCallAt: new Date(),
      },
    });
  }

  async assignToAgent(leadId: string, userId: string): Promise<CampaignLead> {
    return this.prisma.campaignLead.update({
      where: { id: leadId },
      data: { user: { connect: { id: userId } } },
    });
  }

  async markAsDead(
    id: string,
    assignment?: CampaignAttemptAssignment,
  ): Promise<CampaignLead> {
    return this.mutateForAssignment(assignment, (tx) =>
      tx.campaignLead.update({
        where: { id },
        data: { deadAt: new Date(), status: CampaignLeadStatus.exhausted },
      }),
    );
  }

  async updateStatus(
    id: string,
    status: CampaignLeadStatus,
    extra?: Partial<
      Pick<
        CampaignLead,
        "lockedBy" | "lockedAt" | "nextCallAt" | "userId" | "priority"
      >
    >,
    assignment?: CampaignAttemptAssignment,
  ): Promise<CampaignLead> {
    return this.mutateForAssignment(assignment, (tx) =>
      tx.campaignLead.update({
        where: { id },
        data: { status, ...extra },
      }),
    );
  }

  private async mutateForAssignment<T>(
    assignment: CampaignAttemptAssignment | undefined,
    mutate: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    if (!assignment) return mutate(this.prisma);
    return this.prisma.$transaction(async (tx) => {
      await assertCampaignAttemptAssignment(tx, assignment);
      return mutate(tx);
    });
  }

  /**
   * Atomically lock the next eligible lead for a campaign using
   * SELECT FOR UPDATE SKIP LOCKED to prevent double-assignment.
   */
  async lockNextLead(
    campaignId: string,
    agentSessionId: string,
    maxAttempts: number,
    organizationId: string,
    localSchedule?: LeadTimezoneSelection,
  ): Promise<CampaignLeadWithFullContact | null> {
    const timezoneFilter = localSchedule
      ? Prisma.sql`
      AND ((cl2."phoneTimezoneVersion" = ${localSchedule.version}
        AND cl2."phoneTimezonePhone" = c."phoneNumber"
        AND cl2."phoneTimezone" IN (${
          localSchedule.eligibleTimezones.length
            ? Prisma.join(localSchedule.eligibleTimezones)
            : Prisma.sql`NULL`
        }))
        ${
          localSchedule.resolveUnclassified !== false
            ? Prisma.sql`OR (cl2."phoneTimezoneVersion" IS DISTINCT FROM ${localSchedule.version}
            OR cl2."phoneTimezonePhone" IS DISTINCT FROM c."phoneNumber")`
            : Prisma.empty
        })`
      : Prisma.empty;
    const result = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE "CampaignLead" cl
      SET "lockedBy" = ${agentSessionId}::uuid,
          "lockedAt" = (NOW() AT TIME ZONE 'UTC'),
          "status" = 'locked'::"CampaignLeadStatus",
          "updatedAt" = (NOW() AT TIME ZONE 'UTC')
      FROM (
        SELECT cl2.id FROM "CampaignLead" cl2
        JOIN "Contact" c ON c.id = cl2."contactId"
        LEFT JOIN "DNCEntry" dnc ON dnc."phoneNumber" = c."phoneNumber"
          AND dnc."organizationId" = ${organizationId}::uuid
        WHERE cl2."campaignId" = ${campaignId}::uuid
          AND c."deletedAt" IS NULL
          AND cl2."status" = 'queued'::"CampaignLeadStatus"
          AND cl2."lockedBy" IS NULL
          ${timezoneFilter}
          AND dnc.id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM "PendingActionFollowUp" f JOIN "PendingAction" a ON a.id = f."pendingActionId"
            WHERE a."organizationId" = ${organizationId}::uuid AND a."contactId" = c.id
              AND f.state NOT IN ('resolved', 'closed')
          )
          AND (cl2."nextCallAt" IS NULL OR cl2."nextCallAt" <= (NOW() AT TIME ZONE 'UTC'))
          AND cl2."attempts" < ${maxAttempts}
        ORDER BY cl2."priority" DESC, cl2."nextCallAt" ASC NULLS FIRST, cl2."createdAt" ASC
        LIMIT 1
        FOR UPDATE OF cl2, c SKIP LOCKED
      ) sub
      WHERE cl.id = sub.id
      RETURNING cl.id
    `;

    if (result.length === 0) return null;

    // Fetch the full lead with contact info
    const lead = await this.prisma.campaignLead.findUnique({
      where: { id: result[0].id },
      include: {
        contact: { select: LEAD_CONTACT_FULL_SELECT },
      },
    });

    return lead as CampaignLeadWithFullContact | null;
  }

  /** Persist a resolution only for this assignment and the destination read. */
  async cachePhoneTimezone(
    lead: Pick<CampaignLead, "id" | "campaignId" | "lockedBy" | "lockedAt">,
    phoneNumber: string,
    timezone: string | null,
    version: string,
  ): Promise<boolean> {
    const result = await this.prisma.campaignLead.updateMany({
      where: {
        id: lead.id,
        campaignId: lead.campaignId,
        lockedBy: lead.lockedBy,
        lockedAt: lead.lockedAt,
        status: "locked",
        contact: { phoneNumber },
      },
      data: {
        phoneTimezone: timezone,
        phoneTimezonePhone: phoneNumber,
        phoneTimezoneVersion: version,
      },
    });
    return result.count === 1;
  }

  /**
   * Release a lead back to queued status.
   *
   * Only genuinely in-flight leads (locked / dialing / in_call / wrap_up) are
   * returned to the queue. A terminal lead (completed / dnc / exhausted) or one
   * already dispositioned must never be resurrected — re-queueing a DNC lead
   * would let it be dialed again, which is a compliance violation.
   *
   * Returns the number of leads actually released (0 if it was already terminal).
   *
   * `lockedBy` releases only a lead that session still holds: a lock the stale
   * sweep already recovered may have been claimed by another agent since, and
   * releasing it would put a lead that agent is calling back in the queue.
   * `lockedAt` also fences a newer lock taken by a restarted session with the
   * same id; recovery passes the timestamp it observed with the reservation.
   * `nextCallAt` keeps a released lead from being handed straight back out.
   */
  async releaseLock(
    id: string,
    options: {
      lockedBy?: string;
      lockedAt?: Date | null;
      nextCallAt?: Date;
    } = {},
  ): Promise<number> {
    return releaseCampaignLeadLock(this.prisma, id, options);
  }

  /**
   * Move a lead the session still holds forward in its call — `in_call` on
   * answer, `wrap_up` on hangup — without regressing it. A lead that was
   * already dispositioned, re-queued or claimed by someone else is left alone.
   */
  async advanceIfHeldBy(
    id: string,
    lockedBy: string,
    status:
      | typeof CampaignLeadStatus.in_call
      | typeof CampaignLeadStatus.wrap_up,
  ): Promise<boolean> {
    const from: CampaignLeadStatus[] = [
      CampaignLeadStatus.locked,
      CampaignLeadStatus.dialing,
    ];
    if (status === CampaignLeadStatus.wrap_up) {
      from.push(CampaignLeadStatus.in_call);
    }
    const result = await this.prisma.campaignLead.updateMany({
      where: { id, lockedBy, status: { in: from } },
      data: { status },
    });
    return result.count === 1;
  }

  /**
   * Batch transition all pending leads to queued when campaign starts.
   */
  async queueAllPending(campaignId: string): Promise<number> {
    const result = await this.prisma.campaignLead.updateMany({
      where: { campaignId, status: CampaignLeadStatus.pending },
      data: { status: CampaignLeadStatus.queued },
    });
    return result.count;
  }

  /**
   * Safety net for orphaned locks: return leads that have been stuck in
   * `locked` longer than the threshold (e.g. an agent session that died mid-lock
   * before the call was placed and was never cleaned up) back to the queue.
   *
   * Retries themselves do NOT rely on this — evaluateRetry re-queues a lead
   * directly with a future nextCallAt and lockNextLead honours it. This only
   * recovers leads that would otherwise be locked forever.
   *
   * Returns the number of leads recovered.
   */
  async requeueStaleLocked(thresholdMs: number): Promise<number> {
    const cutoff = new Date(Date.now() - thresholdMs);
    const reclaimable = Prisma.sql`lead."status" = 'locked'
        AND lead."lockedAt" < (${cutoff}::timestamptz AT TIME ZONE 'UTC')
        AND NOT EXISTS (
          SELECT 1 FROM "CallAttempt" attempt
          LEFT JOIN "Call" call ON call."id" = attempt."callId"
          LEFT JOIN "AgentSession" session ON session."id" = attempt."agentSessionId"
          WHERE attempt."campaignLeadId" = lead."id" AND (
            (call."id" IS NOT NULL AND call."endedAt" IS NULL)
            OR (
              call."id" IS NOT NULL AND attempt."status" NOT IN ('ended', 'dispositioned')
              AND session."id" = lead."lockedBy" AND session."currentLeadId" = lead."id"
            )
            OR (${unconfirmedDialSql()})
            OR (
              attempt."status" IN ('created', 'dialing')
              AND session."id" = lead."lockedBy"
              AND session."currentLeadId" = lead."id"
              AND session."status" IN ('reserved', 'dialing', 'in_call')
            )
          )
        )`;
    const candidates = await this.prisma.$queryRaw<
      Array<{ id: string; lockedBy: string | null; lockedAt: Date }>
    >`
      SELECT lead."id", lead."lockedBy", lead."lockedAt" FROM "CampaignLead" lead
      WHERE ${reclaimable}
      ORDER BY lead."lockedAt", lead."id" LIMIT 100`;
    let recovered = 0;
    for (const candidate of candidates) {
      recovered += await this.prisma.$transaction(async (tx) => {
        // Provider binding takes the session lock before the attempt lock too.
        // Lock every attempt's session, including historical owners, in order.
        await tx.$queryRaw`SELECT "id" FROM "AgentSession"
          WHERE "id" = ${candidate.lockedBy}::uuid OR "id" IN (
            SELECT "agentSessionId" FROM "CallAttempt" WHERE "campaignLeadId" = ${candidate.id}::uuid
          ) ORDER BY "id" FOR UPDATE`;
        await tx.$queryRaw`SELECT "id" FROM "CallAttempt"
          WHERE "campaignLeadId" = ${candidate.id}::uuid ORDER BY "id" FOR UPDATE`;
        const eligible = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT lead."id" FROM "CampaignLead" lead
          WHERE lead."id" = ${candidate.id}::uuid
            AND lead."lockedBy" IS NOT DISTINCT FROM ${candidate.lockedBy}::uuid
            AND lead."lockedAt" = (${candidate.lockedAt}::timestamptz AT TIME ZONE 'UTC')
            AND ${reclaimable} FOR UPDATE`;
        if (!eligible.length) return 0;
        // No provider leg was placed: discard it so it cannot count as a call
        // or be bound/dispatched after recovery.
        await tx.callAttempt.deleteMany({
          where: {
            campaignLeadId: candidate.id,
            callId: null,
            status: { in: ["created", "dialing"] },
          },
        });
        if (candidate.lockedBy) {
          await tx.agentSession.updateMany({
            where: {
              id: candidate.lockedBy,
              currentLeadId: candidate.id,
              status: { in: ["reserved", "dialing", "in_call"] },
            },
            data: { status: "paused", currentLeadId: null },
          });
          await tx.agentSession.updateMany({
            where: { id: candidate.lockedBy, currentLeadId: candidate.id },
            data: { currentLeadId: null },
          });
        }
        return (
          await tx.campaignLead.updateMany({
            where: {
              id: candidate.id,
              status: "locked",
              lockedBy: candidate.lockedBy,
              lockedAt: candidate.lockedAt,
            },
            data: { status: "queued", lockedBy: null, lockedAt: null },
          })
        ).count;
      });
    }
    return recovered;
  }

  /**
   * Count leads by status for a campaign.
   */
  async countByStatus(
    campaignId: string,
  ): Promise<{ status: CampaignLeadStatus; count: number }[]> {
    const results = await this.prisma.campaignLead.groupBy({
      by: ["status"],
      where: { campaignId },
      _count: true,
    });
    return results.map((r) => ({ status: r.status, count: r._count }));
  }

  /**
   * Check if all leads in a campaign are in terminal states.
   */
  async allLeadsTerminal(campaignId: string): Promise<boolean> {
    const terminalStatuses: CampaignLeadStatus[] = [
      CampaignLeadStatus.completed,
      CampaignLeadStatus.exhausted,
      CampaignLeadStatus.dnc,
    ];
    const nonTerminal = await this.prisma.campaignLead.count({
      where: {
        campaignId,
        status: { notIn: terminalStatuses },
      },
    });
    return nonTerminal === 0;
  }
}
