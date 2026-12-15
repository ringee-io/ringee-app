import { Injectable } from "@nestjs/common";
import {
  AiVoiceAgentAnsweredBy,
  AiVoiceAgentCall,
  AiVoiceAgentCallStatus,
  AiVoiceAgentOutcome,
  LeadQualificationAction,
  Call,
  Prisma,
} from "@prisma/client";
import {
  buildOwnershipFilter,
  workspaceKeyOf,
  OwnershipContext,
} from "@ringee/platform";
import { workspaceOwnershipSql } from "./workspace-scope";
import { PrismaService } from "../prisma.service";

type QualificationUpdate = {
  data: Prisma.AiVoiceAgentCallUncheckedUpdateInput;
  actions?: Array<{ id: string; configuration: object }>;
  doNotContact?: boolean;
} | null;

/** Pin admission shares the agent row with version publication. A preparation
 * that loses a save cannot persist an ID which housekeeping may now retire. */
export async function assertQualificationSnapshotCurrent(
  tx: Prisma.TransactionClient,
  data: Prisma.AiVoiceAgentCallUncheckedCreateInput,
) {
  const snapshot = data.qualificationSnapshot;
  if (!snapshot || snapshot === Prisma.DbNull || snapshot === Prisma.JsonNull)
    return;
  const pin = snapshot as {
    version?: number;
    insightIds?: { qualification?: string };
  };
  const [agent] = await tx.$queryRaw<
    Array<{ qualificationVersion: number; analysisSettings: Prisma.JsonValue }>
  >`
    SELECT "qualificationVersion", "analysisSettings" FROM "AiVoiceAgent"
    WHERE "id" = ${data.agentId}::uuid AND ${workspaceOwnershipSql({ userId: data.userId, organizationId: data.organizationId ?? null })}
    FOR SHARE`;
  const analysis = agent?.analysisSettings as {
    qualificationInsightVersion?: number;
    insightIds?: { qualification?: string };
  } | null;
  if (
    !agent ||
    agent.qualificationVersion !== pin.version ||
    analysis?.qualificationInsightVersion !== pin.version ||
    !pin.insightIds?.qualification ||
    analysis.insightIds?.qualification !== pin.insightIds.qualification
  )
    throw new Error(
      "Qualification configuration changed before placement. Try again.",
    );
}

/**
 * The agent-side half of a call. The telephony half is a `Call` row; the two
 * are joined through `callId`, which stays null until the provider accepts the
 * call.
 */
@Injectable()
export class AiVoiceAgentCallRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(
    data: Prisma.AiVoiceAgentCallUncheckedCreateInput,
  ): Promise<AiVoiceAgentCall> {
    if (!data.qualificationSnapshot)
      return this.prisma.aiVoiceAgentCall.create({ data });
    return this.prisma.$transaction(async (tx) => {
      await assertQualificationSnapshotCurrent(tx, data);
      return tx.aiVoiceAgentCall.create({ data });
    });
  }

  /** Inline AI starts and queued commits share the same workspace lock. Human
   * calling remains subject to its existing, separate concurrency policy. */
  createIfBelowLimit(
    ctx: OwnershipContext,
    data: Prisma.AiVoiceAgentCallUncheckedCreateInput,
    cap: { max: number; liveSince: Date },
  ): Promise<AiVoiceAgentCall | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`dispatch-commit:${workspaceKeyOf(ctx)}`}, 0))`;
      const live = await tx.aiVoiceAgentCall.count({
        where: {
          ...buildOwnershipFilter(ctx),
          status: { in: ["created", "initiating", "ringing", "in_progress"] },
          OR: [
            { dispatch: { dispatchedAt: { gte: cap.liveSince } } },
            { dispatch: null, createdAt: { gte: cap.liveSince } },
          ],
        },
      });
      if (live >= cap.max) return null;
      await assertQualificationSnapshotCurrent(tx, data);
      return tx.aiVoiceAgentCall.create({ data });
    });
  }

  findById(id: string): Promise<AiVoiceAgentCall | null> {
    return this.prisma.aiVoiceAgentCall.findUnique({ where: { id } });
  }

  /** Workspace-checked lookup for anything a request can reach. */
  findByIdForOwner(
    ctx: OwnershipContext,
    id: string,
  ): Promise<AiVoiceAgentCall | null> {
    return this.prisma.aiVoiceAgentCall.findFirst({
      where: { id, ...buildOwnershipFilter(ctx) },
      include: { dispatch: { select: { queuedAt: true, expiresAt: true } } },
    });
  }

  findByCallId(callId: string): Promise<AiVoiceAgentCall | null> {
    return this.prisma.aiVoiceAgentCall.findUnique({ where: { callId } });
  }

  /** The agent call whose booking tool created a meeting, if one did. */
  findByMeetingId(meetingId: string): Promise<AiVoiceAgentCall | null> {
    return this.prisma.aiVoiceAgentCall.findFirst({
      where: { meetingId },
      orderBy: { createdAt: "asc" },
    });
  }

  /** Stored conversation summaries of some telephony calls, by call id. */
  async findSummariesByCallIds(
    callIds: string[],
  ): Promise<Map<string, string>> {
    if (callIds.length === 0) return new Map();
    const rows = await this.prisma.aiVoiceAgentCall.findMany({
      where: { callId: { in: callIds }, summary: { not: null } },
      select: { callId: true, summary: true },
    });
    return new Map(
      rows.flatMap((row) =>
        row.callId && row.summary ? [[row.callId, row.summary] as const] : [],
      ),
    );
  }

  /** The call a durable caller persisted under this key, if any. */
  findByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<AiVoiceAgentCall | null> {
    return this.prisma.aiVoiceAgentCall.findUnique({
      where: { idempotencyKey },
    });
  }

  /** Retire only an inline start proven unsent by the dispatch gate. The
   * failed operation stays in history; the same client key may retry later.
   * A queue operation or any provider handle makes retirement impossible. */
  async releaseUnsentIdempotencyKey(
    ctx: OwnershipContext,
    id: string,
    idempotencyKey: string,
  ): Promise<boolean> {
    const result = await this.prisma.aiVoiceAgentCall.updateMany({
      where: {
        id,
        ...buildOwnershipFilter(ctx),
        idempotencyKey,
        status: AiVoiceAgentCallStatus.failed,
        providerCallControlId: null,
        dispatch: null,
        OR: [
          { callId: null },
          { call: { is: { callControlId: null, providerCallId: null } } },
        ],
      },
      data: { idempotencyKey: null },
    });
    return result.count === 1;
  }

  /**
   * The workspace's recent calls to one number, newest first — the history a
   * new conversation with that person is given as context.
   */
  listRecentToNumberForOwner(
    ctx: OwnershipContext,
    toNumber: string,
    take: number,
  ): Promise<AiVoiceAgentCall[]> {
    return this.prisma.aiVoiceAgentCall.findMany({
      where: { ...buildOwnershipFilter(ctx), toNumber },
      orderBy: { createdAt: "desc" },
      take,
    });
  }

  /**
   * Whether an agent call to this number is still being dialed or is live, so
   * an automation never rings the same person twice at once.
   */
  async hasLiveCallToNumber(
    ctx: OwnershipContext,
    toNumber: string,
    since: Date,
    excludeId?: string,
  ): Promise<boolean> {
    const count = await this.prisma.aiVoiceAgentCall.count({
      where: {
        ...buildOwnershipFilter(ctx),
        toNumber,
        ...(excludeId ? { id: { not: excludeId } } : {}),
        createdAt: { gte: since },
        status: {
          in: [
            // A call waiting for capacity will ring this person as soon as it
            // is placed, so it counts: an automation must not queue a second
            // one behind it.
            AiVoiceAgentCallStatus.queued,
            AiVoiceAgentCallStatus.created,
            AiVoiceAgentCallStatus.initiating,
            AiVoiceAgentCallStatus.ringing,
            AiVoiceAgentCallStatus.in_progress,
          ],
        },
      },
    });
    return count > 0;
  }

  /** Recent calls of some agents, for the rail's activity list. */
  listRecentForAgents(
    ctx: OwnershipContext,
    agentIds: string[],
    since: Date,
    take: number,
  ): Promise<AiVoiceAgentCall[]> {
    if (agentIds.length === 0) return Promise.resolve([]);
    return this.prisma.aiVoiceAgentCall.findMany({
      where: {
        ...buildOwnershipFilter(ctx),
        agentId: { in: agentIds },
        createdAt: { gte: since },
      },
      orderBy: { updatedAt: "desc" },
      take,
    });
  }

  /**
   * Which of `ids` are agent calls. A callback an agent scheduled reuses its
   * call's id (`CallbackService.scheduleFromVoiceAgent`), so this tells the
   * callbacks the agent will place itself from the ones a person owes.
   */
  async findExistingIds(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.aiVoiceAgentCall.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  markInboundStarted(id: string, conversationId: string | null) {
    return this.prisma.aiVoiceAgentCall.updateMany({
      where: { id, status: AiVoiceAgentCallStatus.initiating },
      data: {
        providerConversationId: conversationId,
        status: AiVoiceAgentCallStatus.in_progress,
      },
    });
  }

  createInboundOnce(
    data: Prisma.AiVoiceAgentCallUncheckedCreateInput & { callId: string },
  ) {
    return this.prisma.aiVoiceAgentCall.upsert({
      where: { callId: data.callId },
      create: data,
      update: {},
    });
  }

  findByConversationId(
    providerConversationId: string,
  ): Promise<AiVoiceAgentCall | null> {
    return this.prisma.aiVoiceAgentCall.findUnique({
      where: { providerConversationId },
    });
  }

  findByCallControlId(
    providerCallControlId: string,
  ): Promise<AiVoiceAgentCall | null> {
    return this.prisma.aiVoiceAgentCall.findFirst({
      where: { providerCallControlId },
      orderBy: { createdAt: "desc" },
    });
  }

  async listForAgent(
    ctx: OwnershipContext,
    agentId: string,
    options?: {
      page?: number;
      limit?: number;
      status?: AiVoiceAgentCallStatus;
      outcome?: AiVoiceAgentOutcome;
      qualificationMemberUserId?: string;
      memberUserId?: string;
    },
  ): Promise<{
    data: AiVoiceAgentCall[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = options?.page ?? 1;
    const limit = options?.limit ?? 20;
    const where: Prisma.AiVoiceAgentCallWhereInput = {
      agentId,
      ...buildOwnershipFilter(ctx),
      ...(ctx.organizationId &&
        options?.memberUserId && { userId: options.memberUserId }),
      ...(options?.status ? { status: options.status } : {}),
      ...(options?.outcome ? { outcome: options.outcome } : {}),
      ...(options?.qualificationMemberUserId
        ? {
            OR: [
              { qualificationSnapshot: { equals: Prisma.DbNull } },
              { userId: options.qualificationMemberUserId },
            ],
          }
        : {}),
    };
    const [total, data] = await Promise.all([
      this.prisma.aiVoiceAgentCall.count({ where }),
      this.prisma.aiVoiceAgentCall.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return { data, total, page, limit };
  }

  /** Serialize qualification writes. Finalization reads current telephony on
   * this connection after the lock, without reserving a second pool slot. */
  async updateQualification(
    ctx: OwnershipContext,
    id: string,
    derive: (
      row: AiVoiceAgentCall,
      telephony: Pick<Call, "answeredAt" | "endedAt" | "startedAt"> | null,
    ) => QualificationUpdate,
    options: { includeTelephony?: boolean } = {},
  ): Promise<AiVoiceAgentCall | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AiVoiceAgentCall" WHERE "id" = ${id}::uuid AND ${workspaceOwnershipSql(ctx)} FOR UPDATE`;
      const row = await tx.aiVoiceAgentCall.findFirst({
        where: { id, ...buildOwnershipFilter(ctx) },
      });
      if (!row) return null;
      const telephony =
        options.includeTelephony && row.callId
          ? await tx.call.findFirst({
              where: { id: row.callId, ...buildOwnershipFilter(ctx) },
              select: { answeredAt: true, endedAt: true, startedAt: true },
            })
          : null;
      const change = derive(row, telephony);
      if (!change) return row;
      const saved = await tx.aiVoiceAgentCall.update({
        where: { id },
        data: change.data,
      });
      if (change.doNotContact) {
        await tx.dNCEntry.createMany({
          data: [
            {
              phoneNumber: row.toNumber,
              userId: row.userId,
              organizationId: row.organizationId,
              source: "lead-qualification",
              reason: "Prospect requested no further contact.",
            },
          ],
          skipDuplicates: true,
        });
      }
      if (change.actions?.length)
        await tx.leadQualificationAction.createMany({
          data: change.actions.map((action) => ({
            agentCallId: id,
            actionId: action.id,
            configuration: action.configuration,
          })),
          skipDuplicates: true,
        });
      return saved;
    });
  }

  listQualificationHistory(
    ctx: OwnershipContext,
    contactId: string,
    memberUserId?: string,
  ) {
    return this.prisma.aiVoiceAgentCall.findMany({
      where: {
        ...buildOwnershipFilter(ctx),
        ...(memberUserId ? { userId: memberUserId } : {}),
        contactId,
        qualificationCompletedAt: { not: null },
      },
      orderBy: { qualificationCompletedAt: "desc" },
      take: 100,
      include: { campaignAttempt: { select: { campaignId: true } } },
    });
  }

  listQualifications(
    ctx: OwnershipContext,
    query: {
      agentId?: string;
      classification?: string;
      minScore?: number;
      maxScore?: number;
      status?: string;
      from?: Date;
      to?: Date;
      campaignId?: string;
      page: number;
      limit: number;
      memberUserId?: string;
      sort?: "score" | "date";
      direction?: "asc" | "desc";
    },
  ) {
    const where: Prisma.AiVoiceAgentCallWhereInput = {
      ...buildOwnershipFilter(ctx),
      ...(query.memberUserId ? { userId: query.memberUserId } : {}),
      qualificationSnapshot: { not: Prisma.DbNull },
      ...(query.agentId ? { agentId: query.agentId } : {}),
      ...(query.classification
        ? { qualificationClassification: query.classification }
        : {}),
      ...(query.status ? { qualificationStatus: query.status } : {}),
      ...(query.minScore !== undefined || query.maxScore !== undefined
        ? { qualificationScore: { gte: query.minScore, lte: query.maxScore } }
        : {}),
      ...(query.from || query.to
        ? { createdAt: { gte: query.from, lte: query.to } }
        : {}),
      ...(query.campaignId
        ? { metadata: { path: ["campaignId"], equals: query.campaignId } }
        : {}),
    };
    return Promise.all([
      this.prisma.aiVoiceAgentCall.count({ where }),
      this.prisma.aiVoiceAgentCall.findMany({
        where,
        include: {
          contact: {
            select: { id: true, name: true, phoneNumber: true, email: true },
          },
          call: { select: { durationSeconds: true, totalCost: true } },
        },
        orderBy:
          query.sort === "score"
            ? [
                {
                  qualificationScore: {
                    sort: query.direction ?? "desc",
                    nulls: "last",
                  },
                },
                { id: "asc" },
              ]
            : [{ createdAt: query.direction ?? "desc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
  }

  async qualificationAnalytics(
    ctx: OwnershipContext,
    filters: {
      agentId?: string;
      classification?: string;
      campaignId?: string;
      from?: Date;
      to?: Date;
      memberUserId?: string;
    },
  ) {
    const conditions = [
      workspaceOwnershipSql(ctx, "q"),
      Prisma.sql`q."qualificationSnapshot" IS NOT NULL`,
      ...(filters.agentId
        ? [Prisma.sql`q."agentId" = ${filters.agentId}::uuid`]
        : []),
      ...(filters.memberUserId
        ? [Prisma.sql`q."userId" = ${filters.memberUserId}::uuid`]
        : []),
      ...(filters.classification
        ? [
            Prisma.sql`q."qualificationClassification" = ${filters.classification}`,
          ]
        : []),
      ...(filters.campaignId
        ? [Prisma.sql`q."metadata"->>'campaignId' = ${filters.campaignId}`]
        : []),
      ...(filters.from
        ? [
            Prisma.sql`q."createdAt" >= (${filters.from}::timestamptz AT TIME ZONE 'UTC')`,
          ]
        : []),
      ...(filters.to
        ? [
            Prisma.sql`q."createdAt" <= (${filters.to}::timestamptz AT TIME ZONE 'UTC')`,
          ]
        : []),
    ];
    const where = Prisma.join(conditions, " AND ");
    const [metrics, classes, reasons, objections] =
      await this.prisma.$transaction(
        [
          this.prisma.$queryRaw<
            Array<{
              totalCalls: number;
              contactsReached: number;
              completed: number;
              averageScore: number | null;
              qualified: number;
              meetingsBooked: number;
              qualifiedMeetings: number;
              averageDuration: number | null;
              totalCost: number;
            }>
          >`SELECT COUNT(*)::int AS "totalCalls", COUNT(DISTINCT q."contactId") FILTER (WHERE c."answeredAt" IS NOT NULL AND (q."answeredBy" IS NULL OR q."answeredBy" NOT IN ('machine','fax')))::int AS "contactsReached", COUNT(*) FILTER (WHERE q."qualificationStatus" IN ('completed','disqualified'))::int AS "completed", AVG(q."qualificationScore")::float AS "averageScore", COUNT(*) FILTER (WHERE q."qualificationCompletedAt" IS NOT NULL AND q."qualificationResult"->>'qualified' = 'true')::int AS "qualified", COUNT(*) FILTER (WHERE q."meetingId" IS NOT NULL)::int AS "meetingsBooked", COUNT(*) FILTER (WHERE q."qualificationCompletedAt" IS NOT NULL AND q."meetingId" IS NOT NULL AND q."qualificationResult"->>'qualified' = 'true')::int AS "qualifiedMeetings", AVG(c."durationSeconds")::float AS "averageDuration", COALESCE(SUM(COALESCE(c."totalCost",0) + COALESCE(q."aiChargedCredits",0)),0)::float AS "totalCost" FROM "AiVoiceAgentCall" q LEFT JOIN "Call" c ON c."id" = q."callId" WHERE ${where}`,
          this.prisma.$queryRaw<
            Array<{ classification: string; count: number }>
          >`SELECT COALESCE(q."qualificationClassification", 'pending') AS classification, COUNT(*)::int AS count FROM "AiVoiceAgentCall" q WHERE ${where} GROUP BY q."qualificationClassification"`,
          this.prisma.$queryRaw<
            Array<{ reason: string; count: number }>
          >`SELECT q."qualificationResult"->>'reason' AS reason, COUNT(*)::int AS count FROM "AiVoiceAgentCall" q WHERE ${where} AND q."qualificationStatus" = 'disqualified' GROUP BY reason ORDER BY count DESC LIMIT 10`,
          this.prisma.$queryRaw<
            Array<{ objection: string; count: number }>
          >`SELECT objection, COUNT(*)::int AS count FROM "AiVoiceAgentCall" q CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(q."qualificationResult"->'objections', '[]'::jsonb)) AS objection WHERE ${where} GROUP BY objection ORDER BY count DESC LIMIT 10`,
        ],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
    return {
      ...metrics[0],
      classifications: classes,
      disqualificationReasons: reasons,
      objections,
    };
  }

  /** Claim once. Idempotent mutations can be retried; uncertain notifications need review. */
  async claimQualificationAction(
    id: string,
    retrySafe: boolean,
    classificationId?: string,
  ): Promise<LeadQualificationAction | null> {
    const now = new Date();
    const [row] = await this.prisma.leadQualificationAction.updateManyAndReturn(
      {
        where: {
          id,
          ...(classificationId
            ? { agentCall: { qualificationClassification: classificationId } }
            : {}),
          attempts: { lt: 8 },
          OR: [
            { status: { in: ["pending", "failed"] } },
            ...(retrySafe
              ? [{ status: "running", leaseUntil: { lt: now } }]
              : []),
          ],
        },
        data: {
          status: "running",
          attempts: { increment: 1 },
          leaseUntil: new Date(now.getTime() + 120_000),
        },
      },
    );
    return row ?? null;
  }

  listQualificationActions(ctx: OwnershipContext, callId: string) {
    return this.prisma.leadQualificationAction.findMany({
      where: {
        agentCallId: callId,
        agentCall: { is: buildOwnershipFilter(ctx) },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  finishQualificationAction(
    id: string,
    claim: Pick<LeadQualificationAction, "status" | "attempts">,
    state: "completed" | "failed" | "skipped" | "review_required",
    error?: string,
  ) {
    return this.prisma.leadQualificationAction.updateMany({
      where: { id, status: claim.status, attempts: claim.attempts },
      data: {
        status: state,
        leaseUntil: null,
        ...(state === "completed" ? { completedAt: new Date() } : {}),
        lastError: error ?? null,
      },
    });
  }

  listPendingQualificationCalls(take = 50) {
    return this.prisma.aiVoiceAgentCall.findMany({
      where: {
        qualificationCompletedAt: { not: null },
        OR: [
          {
            qualificationActions: {
              some: {
                status: { in: ["pending", "failed"] },
                attempts: { lt: 8 },
              },
            },
          },
          {
            qualificationActions: {
              some: { status: "running", leaseUntil: { lt: new Date() } },
            },
          },
        ],
      },
      orderBy: { updatedAt: "asc" },
      take,
    });
  }

  listPendingQualificationAnalysis(
    take = 50,
    missingAnalysisBefore?: Date,
    endedBefore = missingAnalysisBefore,
  ) {
    return this.prisma.aiVoiceAgentCall.findMany({
      where: {
        qualificationCompletedAt: null,
        qualificationSnapshot: { not: Prisma.DbNull },
        OR: [
          { qualificationAnalysis: { not: Prisma.DbNull } },
          ...(missingAnalysisBefore
            ? [
                {
                  status: {
                    in: [
                      "completed",
                      "no_answer",
                      "busy",
                      "voicemail",
                      "failed",
                      "cancelled",
                      "expired",
                    ] as AiVoiceAgentCallStatus[],
                  },
                  OR: [
                    { call: { is: { endedAt: { lte: endedBefore } } } },
                    {
                      call: {
                        is: {
                          endedAt: null,
                          startedAt: { lte: missingAnalysisBefore },
                        },
                      },
                    },
                    { callId: null, createdAt: { lte: missingAnalysisBefore } },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: { updatedAt: "asc" },
      take,
    });
  }

  update(
    id: string,
    data: Prisma.AiVoiceAgentCallUncheckedUpdateInput,
  ): Promise<AiVoiceAgentCall> {
    return this.prisma.aiVoiceAgentCall.update({ where: { id }, data });
  }

  /**
   * Pins the calendar this call books against, the first time the agent's tools
   * need one.
   *
   * A conditional write, so the pin is set once: editing the agent mid-call
   * must not move the booking to a different calendar than the one whose times
   * the person was already offered.
   */
  async pinCalendarIfUnset(
    id: string,
    calendarId: string,
  ): Promise<AiVoiceAgentCall | null> {
    const [updated] = await this.prisma.aiVoiceAgentCall.updateManyAndReturn({
      where: { id, calendarId: null },
      data: { calendarId },
    });
    return updated ?? null;
  }

  /**
   * Atomically changes the outcome only when it is a real transition.
   * Concurrent replays of the same analysis therefore have a single winner,
   * whose persisted `updatedAt` is the revision for downstream idempotency.
   *
   * The guards are conditions of the write itself, so what was stored after
   * the caller read the row still counts. `protectToolActions`: a meeting
   * action a tool recorded on the call stands. `keepOutcomes`: outcomes this
   * write never replaces with another. `unlessAnsweredBy`: answering-machine
   * verdicts on whose calls this write never lands.
   */
  async updateOutcomeIfChanged(
    id: string,
    outcome: AiVoiceAgentOutcome,
    guards: {
      protectToolActions?: boolean;
      keepOutcomes?: readonly AiVoiceAgentOutcome[];
      unlessAnsweredBy?: readonly AiVoiceAgentAnsweredBy[];
    } = {},
  ): Promise<AiVoiceAgentCall | null> {
    const kept = (guards.keepOutcomes ?? []).filter(
      (keptOutcome) => keptOutcome !== outcome,
    );
    const verdicts = [...(guards.unlessAnsweredBy ?? [])];
    const [updated] = await this.prisma.aiVoiceAgentCall.updateManyAndReturn({
      where: {
        id,
        AND: [
          { OR: [{ outcome: null }, { outcome: { not: outcome } }] },
          // A tool's recorded action stands over a later analysis. A call
          // with no Call row carries no such action, so its analysis lands.
          ...(guards.protectToolActions
            ? [
                {
                  OR: [
                    { callId: null },
                    { call: { automationActions: { none: {} } } },
                  ],
                },
              ]
            : []),
          ...(kept.length
            ? [{ OR: [{ outcome: null }, { outcome: { notIn: kept } }] }]
            : []),
          ...(verdicts.length
            ? [
                {
                  OR: [
                    { answeredBy: null },
                    { answeredBy: { notIn: verdicts } },
                  ],
                },
              ]
            : []),
        ],
      },
      data: { outcome },
    });
    return updated ?? null;
  }

  /**
   * Settle the AI-usage charge exactly once. `costSettledAt` is the idempotency
   * guard (BILL-003/BILL-004): a replay updates zero rows and returns false.
   */
  async settleAiCostOnce(
    id: string,
    costUsd: number,
    chargedCredits: number,
  ): Promise<boolean> {
    const res = await this.prisma.aiVoiceAgentCall.updateMany({
      where: { id, costSettledAt: null },
      data: {
        aiCostUsd: costUsd,
        aiChargedCredits: chargedCredits,
        costSettledAt: new Date(),
      },
    });
    return res.count === 1;
  }

  /** Records that the debit for a claimed settlement actually went through. */
  async markAiCostDebited(id: string): Promise<void> {
    await this.prisma.aiVoiceAgentCall.update({
      where: { id },
      data: { aiCostDebitedAt: new Date() },
    });
  }

  /**
   * Records an answering-machine verdict, the first one only (AGENT-026).
   *
   * Written only on a call that asked for detection, so a verdict nobody
   * requested is never stored or charged, and only while none is stored, so a
   * replayed or late callback cannot change what the call was classified as.
   * Returns the row as it now stands, whichever delivery wrote the verdict.
   */
  async recordAnsweredBy(
    id: string,
    answeredBy: AiVoiceAgentAnsweredBy,
  ): Promise<AiVoiceAgentCall | null> {
    await this.prisma.aiVoiceAgentCall.updateMany({
      where: { id, answeredBy: null, amdMode: { not: null } },
      data: { answeredBy },
    });
    return this.prisma.aiVoiceAgentCall.findUnique({ where: { id } });
  }

  /**
   * Claims a detection's charge before it is debited (BILL-023). The price is
   * written once, so a retried debit takes the amount first priced rather than
   * one recomputed at whatever margin is configured by then, and the call's
   * breakdown always matches its ledger row. Returns whether this write made
   * the claim: a replay, or a worker that lost the race, gets false.
   */
  async claimAmdCharge(
    id: string,
    costUsd: number,
    chargedCredits: number,
  ): Promise<boolean> {
    const res = await this.prisma.aiVoiceAgentCall.updateMany({
      where: { id, amdChargedCredits: null },
      data: { amdCostUsd: costUsd, amdChargedCredits: chargedCredits },
    });
    return res.count === 1;
  }

  /**
   * Records that a claimed detection charge was debited, which is what takes
   * the call off the sweep. Kept apart from the claim, as `aiCostDebitedAt`
   * is from `costSettledAt`: a call interrupted between the claim and the
   * debit stays owed, and the sweep finishes the debit.
   */
  async markAmdDebited(id: string): Promise<void> {
    await this.prisma.aiVoiceAgentCall.updateMany({
      where: { id, amdDebitedAt: null },
      data: { amdDebitedAt: new Date() },
    });
  }

  /**
   * Rows the reconciliation sweep still owes work on.
   *
   * Two kinds, not one: a call that has not been priced yet, and a call whose
   * settlement was claimed but whose debit never completed — a crash between
   * the two leaves `costSettledAt` set with no credits taken, and filtering on
   * `costSettledAt: null` alone would drop that call for good.
   *
   * Either provider handle qualifies. `providerConversationId` is only ever
   * written by the conversation webhook, so requiring it here hid every call
   * whose webhook never arrived — permanently, and silently, because those
   * calls are exactly the ones nothing else was going to settle. The control
   * id is written when the call is placed and is enough to price it.
   *
   * The voice leg counts as outstanding work too. Its marker lives on the
   * `Call` row (`totalCost`), the same one the cost webhook claims, so the two
   * halves of an agent call are settled by whichever path gets there first and
   * neither can strand the other.
   *
   * A call still sitting in a dialing state is outstanding work as well, even
   * once every penny of it is settled. Nobody is on Ringee's end of an agent
   * leg, so the provider's status callback is the only thing that would ever
   * move it — and a call whose callback never arrived is stuck at `initiating`
   * with its money already taken, which no other list would ever pick up
   * again. Bounded by `stalledAfter` so a call the provider will never report
   * on stops being chased instead of holding a slot in the sweep forever.
   *
   * So is an answering-machine detection that ran and is not debited yet
   * (BILL-023). Its verdict can land after everything else on the call has
   * settled — a callback retried late — and without its own condition here
   * the charge would wait for a sweep that never comes back to the call.
   */
  listUnsettled(
    window: { updatedBefore: Date; stalledAfter: Date },
    take = 50,
  ): Promise<AiVoiceAgentCall[]> {
    return this.prisma.aiVoiceAgentCall.findMany({
      where: {
        OR: [
          { providerConversationId: { not: null } },
          { providerCallControlId: { not: null } },
        ],
        updatedAt: { lt: window.updatedBefore },
        AND: [
          {
            OR: [
              { costSettledAt: null },
              { aiCostDebitedAt: null },
              { call: { is: { totalCost: null } } },
              {
                amdMode: { not: null },
                answeredBy: { not: null },
                amdDebitedAt: null,
              },
              {
                status: {
                  in: [
                    AiVoiceAgentCallStatus.created,
                    AiVoiceAgentCallStatus.initiating,
                    AiVoiceAgentCallStatus.ringing,
                    AiVoiceAgentCallStatus.in_progress,
                  ],
                },
                createdAt: { gte: window.stalledAfter },
              },
            ],
          },
        ],
      },
      orderBy: { updatedAt: "asc" },
      take,
    });
  }

  /**
   * Calls that connected but whose recording or transcript is still missing.
   *
   * The artifacts of a call are published on their own schedule, independent
   * of the usage records that price it — so a call routinely settles its money
   * on the first sweep while its recording is still being written. Settled
   * calls leave `listUnsettled`, which is why they need a list of their own:
   * without one, an artifact that was a minute late was never fetched again.
   *
   * Bounded at both ends on purpose. Only `completed` calls are considered —
   * a call that was never answered has no audio and no conversation to wait
   * for — and only inside `endedAfter`, so calls whose recording genuinely
   * never existed stop being chased instead of being retried forever.
   */
  listMissingArtifacts(
    window: { endedAfter: Date; updatedBefore: Date },
    take = 50,
  ): Promise<AiVoiceAgentCall[]> {
    return this.prisma.aiVoiceAgentCall.findMany({
      where: {
        status: AiVoiceAgentCallStatus.completed,
        callId: { not: null },
        updatedAt: { gte: window.endedAfter, lt: window.updatedBefore },
        call: {
          is: {
            OR: [
              { recordings: { none: { status: "completed" } } },
              { callTranscriptions: { none: { status: "completed" } } },
            ],
          },
        },
      },
      orderBy: { updatedAt: "asc" },
      take,
    });
  }
}
