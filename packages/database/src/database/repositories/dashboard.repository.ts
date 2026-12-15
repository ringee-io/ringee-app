import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import {
  CallbackStatus,
  CallOutcome,
  MeetingStatus,
  Prisma,
} from "@prisma/client";
import { DashboardContext } from "@ringee/platform";
import {
  callAgentSql,
  callAgentWhere,
  type HistoryAgentFilter,
} from "./history-filters";
import {
  agentFilterExceptions,
  callbackAgentWhere,
} from "./callback-task.repository";
import {
  UNANSWERED_OUTCOMES,
  answeredCallWhere,
  isAnsweredCallSql,
} from "./answered-call.sql";

export type DashboardAnalyticsContext = DashboardContext & {
  aiAgent?: HistoryAgentFilter;
};

/**
 * Build ownership filter for dashboard queries.
 *
 * For personal scope: always filter by userId + organizationId IS NULL
 * For organization scope (admins): filter by organizationId, optionally narrowing
 * to a specific member. Non-admins are always restricted to their own data.
 */
function buildDashboardFilter(ctx: DashboardContext): Prisma.CallWhereInput {
  if (!ctx.organizationId || ctx.scope === "personal") {
    return { userId: ctx.userId, organizationId: null };
  }

  if (ctx.isOrgAdmin) {
    if (ctx.filterMemberId) {
      return {
        userId: ctx.filterMemberId,
        organizationId: ctx.organizationId,
      };
    }
    return { organizationId: ctx.organizationId };
  }

  return { userId: ctx.userId, organizationId: ctx.organizationId };
}

function buildMeetingFilter(ctx: DashboardContext): Prisma.MeetingWhereInput {
  if (!ctx.organizationId || ctx.scope === "personal") {
    return { userId: ctx.userId, organizationId: null };
  }

  if (ctx.isOrgAdmin) {
    if (ctx.filterMemberId) {
      return {
        userId: ctx.filterMemberId,
        organizationId: ctx.organizationId,
      };
    }
    return { organizationId: ctx.organizationId };
  }

  return { userId: ctx.userId, organizationId: ctx.organizationId };
}

function buildCallbackFilter(
  ctx: DashboardContext,
): Prisma.CallbackTaskWhereInput {
  if (!ctx.organizationId || ctx.scope === "personal") {
    return { userId: ctx.userId, organizationId: null };
  }

  if (ctx.isOrgAdmin) {
    if (ctx.filterMemberId) {
      return {
        userId: ctx.filterMemberId,
        organizationId: ctx.organizationId,
      };
    }
    return { organizationId: ctx.organizationId };
  }

  return { userId: ctx.userId, organizationId: ctx.organizationId };
}

/**
 * Sentinel campaign filter meaning "only calls made OUTSIDE any campaign" —
 * i.e. the manual dialer, the extension, call sessions and the SDK. Mirrors the
 * `all` / `none` sentinels used elsewhere (backoffice campaign analytics).
 */
export const NO_CAMPAIGN = "none";

function isNoCampaign(ctx: DashboardContext): boolean {
  return ctx.campaignId === NO_CAMPAIGN;
}

/**
 * Prisma `where` fragment restricting Calls to a campaign via CallAttempt.
 * Empty when no campaign is selected; `NO_CAMPAIGN` inverts it to the calls
 * that have no attempt at all.
 */
function callCampaignWhere(ctx: DashboardContext): Prisma.CallWhereInput {
  if (!ctx.campaignId) return {};
  if (isNoCampaign(ctx)) return { callAttempts: { none: {} } };
  return { callAttempts: { some: { campaignId: ctx.campaignId } } };
}

/**
 * Raw-SQL fragment restricting a `Call` row (referenced by `alias`) to a
 * campaign. Used by the $queryRaw aggregations. Returns Prisma.empty when no
 * campaign is selected.
 */
function callCampaignSql(
  ctx: DashboardContext,
  callIdColumn: Prisma.Sql,
): Prisma.Sql {
  if (!ctx.campaignId) return Prisma.empty;
  if (isNoCampaign(ctx)) {
    return Prisma.sql`AND NOT EXISTS (
      SELECT 1 FROM "CallAttempt" ca
      WHERE ca."callId" = ${callIdColumn}
    )`;
  }
  return Prisma.sql`AND EXISTS (
    SELECT 1 FROM "CallAttempt" ca
    WHERE ca."callId" = ${callIdColumn}
      AND ca."campaignId" = ${ctx.campaignId}::uuid
  )`;
}

/**
 * Raw-SQL twin of the outcome filter: only calls with `ctx.outcome`, which
 * restricts every block of the dashboard and of `get_call_analytics`.
 */
function callOutcomeSql(ctx: DashboardContext, column: Prisma.Sql): Prisma.Sql {
  return ctx.outcome
    ? Prisma.sql`AND ${column} = ${ctx.outcome}::"CallOutcome"`
    : Prisma.empty;
}

/** `AND` of the conditions that apply; nothing when none does. */
function allOf<T>(...conditions: (T | undefined)[]): { AND?: T[] } {
  const present = conditions.filter(
    (condition): condition is T => condition !== undefined,
  );
  return present.length ? { AND: present } : {};
}

/** Campaign filter for Meetings, applied through the originating call. */
function meetingCampaignWhere(ctx: DashboardContext): Prisma.MeetingWhereInput {
  if (!ctx.campaignId) return {};
  if (isNoCampaign(ctx)) {
    // Booked off a non-campaign call, or with no call at all.
    return { OR: [{ callId: null }, { call: { callAttempts: { none: {} } } }] };
  }
  return { call: { callAttempts: { some: { campaignId: ctx.campaignId } } } };
}

/** Campaign filter for CallbackTasks, applied through the linked lead. */
function callbackCampaignWhere(
  ctx: DashboardContext,
): Prisma.CallbackTaskWhereInput {
  if (!ctx.campaignId) return {};
  if (isNoCampaign(ctx)) return { campaignLeadId: null };
  return { campaignLead: { campaignId: ctx.campaignId } };
}

/**
 * Derive raw-SQL owner filters (userId / organizationId) from the resolved
 * ownership filter so that personal scope, member scope and org scope all map
 * to the SAME predicate the Prisma queries use. Columns are referenced through
 * the supplied `userCol` / `orgCol` SQL so the helper works with or without a
 * table alias.
 */
function rawOwnerFilters(
  owner: Prisma.CallWhereInput,
  userCol: Prisma.Sql,
  orgCol: Prisma.Sql,
): { userFilter: Prisma.Sql; orgFilter: Prisma.Sql } {
  const userId =
    "userId" in owner ? (owner.userId as string | undefined) : undefined;
  const userFilter = userId
    ? Prisma.sql`AND ${userCol} = ${userId}::uuid`
    : Prisma.empty;

  const orgId =
    "organizationId" in owner
      ? (owner.organizationId as string | null | undefined)
      : undefined;
  const orgFilter =
    orgId === null
      ? Prisma.sql`AND ${orgCol} IS NULL`
      : orgId
        ? Prisma.sql`AND ${orgCol} = ${orgId}::uuid`
        : Prisma.empty;

  return { userFilter, orgFilter };
}

function dateRange(ctx: DashboardContext) {
  if (ctx.dateRange) return ctx.dateRange;
  const end = new Date();
  const start = new Date();
  start.setDate(end.getDate() - 30);
  return { start, end };
}

// What counts as an answered call — the pickup, unless it was recorded as a
// voicemail or a no answer, and never a voicemail drop — is CALL-012, defined
// once in `answered-call.sql.ts` for this dashboard and the campaign ones.

/** Answered calls that still never reached the person they were for. */
const NO_CONVERSATION_OUTCOMES: CallOutcome[] = [
  ...UNANSWERED_OUTCOMES,
  CallOutcome.wrong_number,
];

@Injectable()
export class DashboardRepository {
  constructor(private prisma: PrismaService) {}

  /**
   * Returns outcome-based KPI counts for the requested period.
   */
  async getKpis(ctx: DashboardAnalyticsContext) {
    const owner = buildDashboardFilter(ctx);
    const meetingOwner = buildMeetingFilter(ctx);
    const callbackOwner = buildCallbackFilter(ctx);
    const { start, end } = dateRange(ctx);

    // Campaign scoping for entities that link to a Call (meetings) or to a
    // campaign lead (callbacks). Keeps every count consistent with the
    // campaign filter applied to the call-level counts.
    const meetingCampaign = meetingCampaignWhere(ctx);
    const callbackCampaign = callbackCampaignWhere(ctx);
    const agentCalls = ctx.aiAgent ? callAgentWhere(ctx.aiAgent) : undefined;
    // A meeting is an agent's when it was booked on that agent's call.
    const linkedAgentCalls = agentCalls
      ? { call: { is: { ...owner, ...agentCalls } } }
      : undefined;
    // An outcome restricts every count to calls with it: meetings and
    // callbacks to the ones scheduled from such a call.
    const linkedOutcome = ctx.outcome
      ? { call: { is: { outcome: ctx.outcome as CallOutcome } } }
      : undefined;
    const scheduledCallbacksWhere = (
      agentCallbacks?: Prisma.CallbackTaskWhereInput,
    ): Prisma.CallbackTaskWhereInput => ({
      ...callbackOwner,
      ...callbackCampaign,
      ...allOf<Prisma.CallbackTaskWhereInput>(agentCallbacks, linkedOutcome),
      scheduledAt: { gte: start, lte: end },
      status: { not: CallbackStatus.cancelled },
    });

    // These reads need the same snapshot. A callback a person adds to an
    // agent's call after the exception query still belongs to them (CALL-016).
    const aiAgent = ctx.aiAgent;
    const agentCallbackCount = aiAgent
      ? await this.prisma.$transaction(
          async (tx) => {
            const people = await this.personCallbacksInView(
              tx,
              ctx,
              callbackOwner,
              start,
              end,
            );
            return tx.callbackTask.count({
              where: scheduledCallbacksWhere(
                callbackAgentWhere(aiAgent, people),
              ),
            });
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
        )
      : undefined;

    const callBaseWhere: Prisma.CallWhereInput = {
      ...owner,
      startedAt: { gte: start, lte: end },
      ...callCampaignWhere(ctx),
      ...agentCalls,
      ...(ctx.outcome ? { outcome: ctx.outcome as CallOutcome } : {}),
    };

    // Under AND, so an outcome filter leaves the other outcomes at zero
    // instead of being replaced by the outcome counted.
    const countByOutcome = (outcome: CallOutcome) =>
      this.prisma.call.count({
        where: { AND: [callBaseWhere, { outcome }] },
      });

    const [
      totalCalls,
      answeredCalls,
      meetingBooked,
      sales,
      interested,
      followUps,
      notInterested,
      noAnswer,
      voicemail,
      wrongNumber,
      gatekeeper,
      callbackOutcomes,
      meetingsScheduled,
      callbacksScheduled,
      avgDurationAgg,
    ] = await Promise.all([
      this.prisma.call.count({ where: callBaseWhere }),
      this.prisma.call.count({
        where: { AND: [callBaseWhere, ...answeredCallWhere()] },
      }),
      countByOutcome(CallOutcome.meeting_booked),
      countByOutcome(CallOutcome.sale),
      countByOutcome(CallOutcome.interested),
      countByOutcome(CallOutcome.follow_up),
      countByOutcome(CallOutcome.not_interested),
      countByOutcome(CallOutcome.no_answer),
      countByOutcome(CallOutcome.voicemail),
      countByOutcome(CallOutcome.wrong_number),
      countByOutcome(CallOutcome.gatekeeper),
      countByOutcome(CallOutcome.callback_scheduled),
      this.prisma.meeting.count({
        where: {
          ...meetingOwner,
          ...meetingCampaign,
          ...allOf<Prisma.MeetingWhereInput>(linkedAgentCalls, linkedOutcome),
          scheduledAt: { gte: start, lte: end },
        },
      }),
      agentCallbackCount ??
        this.prisma.callbackTask.count({ where: scheduledCallbacksWhere() }),
      this.prisma.call.aggregate({
        where: {
          ...callBaseWhere,
          durationSeconds: { not: null },
        },
        _avg: { durationSeconds: true },
      }),
    ]);

    const conversionRate =
      answeredCalls > 0 ? (sales / answeredCalls) * 100 : 0;
    const meetingRate =
      answeredCalls > 0 ? (meetingsScheduled / answeredCalls) * 100 : 0;
    const positiveOutcomeRate =
      answeredCalls > 0
        ? ((sales + meetingBooked + interested) / answeredCalls) * 100
        : 0;
    const answerRate = totalCalls > 0 ? (answeredCalls / totalCalls) * 100 : 0;

    return {
      totalCalls,
      answeredCalls,
      meetingsBooked: meetingsScheduled,
      meetingOutcomeNoEvent: Math.max(meetingBooked - meetingsScheduled, 0),
      sales,
      interested,
      followUps,
      notInterested,
      noAnswer,
      voicemail,
      wrongNumber,
      gatekeeper,
      callbackScheduled: callbackOutcomes,
      callbacksScheduled,
      conversionRate: round(conversionRate),
      meetingRate: round(meetingRate),
      positiveOutcomeRate: round(positiveOutcomeRate),
      answerRate: round(answerRate),
      averageDuration: round(avgDurationAgg._avg.durationSeconds ?? 0),
      rangeStart: start.toISOString(),
      rangeEnd: end.toISOString(),
    };
  }

  /**
   * The callbacks people scheduled on agents' calls among the ones the KPI
   * count reads: its workspace, member, period, campaign and outcome, never
   * cancelled (`agentFilterExceptions`). Past the limit it throws
   * `AgentFilterTooBroadError`: a shorter period.
   */
  private personCallbacksInView(
    client: Prisma.TransactionClient,
    ctx: DashboardAnalyticsContext,
    callbackOwner: Prisma.CallbackTaskWhereInput,
    start: Date,
    end: Date,
  ): Promise<string[]> {
    // buildCallbackFilter names the workspace and, when narrowed, the member.
    const { userId, organizationId } = callbackOwner as {
      userId?: string;
      organizationId?: string | null;
    };
    return agentFilterExceptions(
      client,
      { userId: ctx.userId, organizationId: organizationId ?? null },
      { aiAgent: ctx.aiAgent, userId, scheduledFrom: start, scheduledTo: end },
      {
        notCancelled: true,
        campaignId: !ctx.campaignId
          ? undefined
          : isNoCampaign(ctx)
            ? null
            : ctx.campaignId,
        callOutcome: ctx.outcome ? (ctx.outcome as CallOutcome) : undefined,
      },
    );
  }

  /**
   * Outcome funnel: Total → Answered → Interested → Meetings → Sales.
   */
  async getOutcomeFunnel(ctx: DashboardAnalyticsContext) {
    const kpis = await this.getKpis(ctx);
    return [
      { label: "Total Calls", value: kpis.totalCalls },
      { label: "Answered", value: kpis.answeredCalls },
      { label: "Interested", value: kpis.interested },
      { label: "Meetings Booked", value: kpis.meetingsBooked },
      { label: "Sales", value: kpis.sales },
    ];
  }

  /**
   * Outcomes over time grouped by day/week/month based on range length.
   */
  async getOutcomesOverTime(ctx: DashboardAnalyticsContext) {
    const owner = buildDashboardFilter(ctx);
    const { start, end } = dateRange(ctx);

    const days = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / 86_400_000),
    );
    const granularity: "day" | "week" | "month" =
      days <= 31 ? "day" : days <= 120 ? "week" : "month";

    const trunc =
      granularity === "day" ? "day" : granularity === "week" ? "week" : "month";

    const { userFilter, orgFilter } = rawOwnerFilters(
      owner,
      Prisma.sql`"userId"`,
      Prisma.sql`"organizationId"`,
    );
    const campaignFilter = callCampaignSql(ctx, Prisma.sql`"Call".id`);

    const rows = await this.prisma.$queryRaw<
      {
        bucket: Date;
        sales: number;
        meeting_booked: number;
        interested: number;
        follow_up: number;
        callback_scheduled: number;
        no_answer: number;
      }[]
    >`
      SELECT
        DATE_TRUNC(${trunc}, "startedAt") AS bucket,
        COUNT(*) FILTER (WHERE outcome = 'sale')::int AS sales,
        COUNT(*) FILTER (WHERE outcome = 'meeting_booked')::int AS meeting_booked,
        COUNT(*) FILTER (WHERE outcome = 'interested')::int AS interested,
        COUNT(*) FILTER (WHERE outcome = 'follow_up')::int AS follow_up,
        COUNT(*) FILTER (WHERE outcome = 'callback_scheduled')::int AS callback_scheduled,
        COUNT(*) FILTER (WHERE outcome = 'no_answer')::int AS no_answer
      FROM "Call"
      WHERE "startedAt" IS NOT NULL
        AND "startedAt" >= (${start}::timestamptz AT TIME ZONE 'UTC')
        AND "startedAt" <= (${end}::timestamptz AT TIME ZONE 'UTC')
        ${userFilter}
        ${orgFilter}
        ${campaignFilter}
        ${callOutcomeSql(ctx, Prisma.sql`"Call".outcome`)}
        ${callAgentSql(ctx.aiAgent, Prisma.sql`"Call".id`, Prisma.sql`"Call".source`)}
      GROUP BY bucket
      ORDER BY bucket ASC
    `;

    return {
      granularity,
      data: rows.map((r) => ({
        bucket: r.bucket,
        sales: Number(r.sales),
        meetingsBooked: Number(r.meeting_booked),
        interested: Number(r.interested),
        followUps: Number(r.follow_up),
        callbacksScheduled: Number(r.callback_scheduled),
        noAnswer: Number(r.no_answer),
      })),
    };
  }

  /**
   * Best time of day — sales / meetings / interested per hour bucket (0-23).
   */
  async getBestTimeOfDay(ctx: DashboardAnalyticsContext) {
    const owner = buildDashboardFilter(ctx);
    const { start, end } = dateRange(ctx);

    const { userFilter, orgFilter } = rawOwnerFilters(
      owner,
      Prisma.sql`"userId"`,
      Prisma.sql`"organizationId"`,
    );
    const campaignFilter = callCampaignSql(ctx, Prisma.sql`"Call".id`);

    const rows = await this.prisma.$queryRaw<
      {
        hour: number;
        sales: number;
        meetings: number;
        interested: number;
        total: number;
      }[]
    >`
      SELECT
        EXTRACT(HOUR FROM "startedAt")::int AS hour,
        COUNT(*) FILTER (WHERE outcome = 'sale')::int AS sales,
        COUNT(*) FILTER (WHERE outcome = 'meeting_booked')::int AS meetings,
        COUNT(*) FILTER (WHERE outcome = 'interested')::int AS interested,
        COUNT(*)::int AS total
      FROM "Call"
      WHERE "startedAt" IS NOT NULL
        AND "startedAt" >= (${start}::timestamptz AT TIME ZONE 'UTC')
        AND "startedAt" <= (${end}::timestamptz AT TIME ZONE 'UTC')
        ${userFilter}
        ${orgFilter}
        ${campaignFilter}
        ${callOutcomeSql(ctx, Prisma.sql`"Call".outcome`)}
        ${callAgentSql(ctx.aiAgent, Prisma.sql`"Call".id`, Prisma.sql`"Call".source`)}
      GROUP BY hour
      ORDER BY hour ASC
    `;

    const map = new Map(rows.map((r) => [Number(r.hour), r]));
    return Array.from({ length: 24 }, (_, hour) => {
      const r = map.get(hour);
      return {
        hour,
        sales: r ? Number(r.sales) : 0,
        meetings: r ? Number(r.meetings) : 0,
        interested: r ? Number(r.interested) : 0,
        total: r ? Number(r.total) : 0,
      };
    });
  }

  /**
   * Distribution of calls by outcome (for donut/horizontal bar chart).
   */
  async getCallsByOutcome(ctx: DashboardAnalyticsContext) {
    const owner = buildDashboardFilter(ctx);
    const { start, end } = dateRange(ctx);

    const grouped = await this.prisma.call.groupBy({
      by: ["outcome"],
      where: {
        ...owner,
        startedAt: { gte: start, lte: end },
        // An outcome filter leaves its own slice, like every other block.
        outcome: ctx.outcome ? (ctx.outcome as CallOutcome) : { not: null },
        ...callCampaignWhere(ctx),
        ...(ctx.aiAgent && callAgentWhere(ctx.aiAgent)),
      },
      _count: { _all: true },
    });

    return grouped
      .map((g) => ({
        outcome: g.outcome as string,
        count: g._count._all,
      }))
      .sort((a, b) => b.count - a.count);
  }

  /**
   * Recent high-value calls. By default surfaces the positive/actionable
   * dispositions (sale, meeting_booked, interested, follow_up,
   * callback_scheduled). When an explicit outcome filter is set, the table
   * narrows to that single outcome so the filter bar actually drives the list.
   */
  async getRecentHighValueCalls(ctx: DashboardContext, limit = 10) {
    const owner = buildDashboardFilter(ctx);
    const { start, end } = dateRange(ctx);

    const outcomeFilter: Prisma.CallWhereInput["outcome"] = ctx.outcome
      ? { equals: ctx.outcome as CallOutcome }
      : {
          in: [
            CallOutcome.sale,
            CallOutcome.meeting_booked,
            CallOutcome.interested,
            CallOutcome.follow_up,
            CallOutcome.callback_scheduled,
          ],
        };

    return this.prisma.call.findMany({
      where: {
        ...owner,
        ...callCampaignWhere(ctx),
        outcome: outcomeFilter,
        startedAt: { gte: start, lte: end },
      },
      orderBy: { startedAt: "desc" },
      take: limit,
      include: {
        contact: { select: { id: true, firstName: true, lastName: true } },
        user: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  /**
   * Upcoming meetings (campaign-aware via the originating call).
   */
  async getUpcomingMeetings(ctx: DashboardContext, limit = 10) {
    const meetingOwner = buildMeetingFilter(ctx);
    const now = new Date();

    return this.prisma.meeting.findMany({
      where: {
        ...meetingOwner,
        ...meetingCampaignWhere(ctx),
        scheduledAt: { gte: now },
        status: { in: [MeetingStatus.scheduled, MeetingStatus.rescheduled] },
      },
      orderBy: { scheduledAt: "asc" },
      take: limit,
      include: {
        contact: { select: { id: true, firstName: true, lastName: true } },
        call: { select: { id: true, outcome: true } },
      },
    });
  }

  /**
   * Upcoming callbacks (scheduled / due CallbackTasks). Campaign-aware via the
   * linked campaign lead. Mirrors getUpcomingMeetings so the dashboard can show
   * both meetings and callbacks side by side.
   */
  async getUpcomingCallbacks(ctx: DashboardContext, limit = 10) {
    const callbackOwner = buildCallbackFilter(ctx);
    const now = new Date();

    return this.prisma.callbackTask.findMany({
      where: {
        ...callbackOwner,
        ...callbackCampaignWhere(ctx),
        scheduledAt: { gte: now },
        status: { in: [CallbackStatus.scheduled, CallbackStatus.due] },
      },
      orderBy: { scheduledAt: "asc" },
      take: limit,
      include: {
        contact: { select: { id: true, firstName: true, lastName: true } },
        call: { select: { id: true, outcome: true } },
      },
    });
  }

  /**
   * One person's own day in the workspace they are in — personal, or theirs
   * inside the organization, never a teammate's: the outbound calls they
   * placed and the ones that reached a person, the meetings they booked (an AI
   * voice agent's calls and bookings are not theirs), and their next meeting
   * still to come or under way.
   */
  async getMyDaySummary(
    owner: { userId: string; organizationId: string | null },
    range: { start: Date; end: Date },
    now: Date,
  ) {
    const callWhere: Prisma.CallWhereInput = {
      userId: owner.userId,
      organizationId: owner.organizationId,
      direction: "outbound",
      createdAt: { gte: range.start, lte: range.end },
      OR: [{ source: null }, { source: { not: "ai_voice_agent" } }],
    };
    const meetingOwner: Prisma.MeetingWhereInput = {
      userId: owner.userId,
      organizationId: owner.organizationId,
    };

    const [calls, conversations, meetingsBooked, upcoming] = await Promise.all([
      this.prisma.call.count({ where: callWhere }),
      this.prisma.call.count({
        where: {
          AND: [callWhere, ...answeredCallWhere(NO_CONVERSATION_OUTCOMES)],
        },
      }),
      this.prisma.meeting.count({
        where: {
          ...meetingOwner,
          createdAt: { gte: range.start, lte: range.end },
          status: { not: MeetingStatus.cancelled },
          // One an AI voice agent booked is the agent's work, not theirs.
          aiVoiceAgentCalls: { none: {} },
        },
      }),
      // A meeting that already started is still "next" until it ends; none
      // here runs longer than a working day.
      this.prisma.meeting.findMany({
        where: {
          ...meetingOwner,
          status: {
            in: [MeetingStatus.scheduled, MeetingStatus.rescheduled],
          },
          scheduledAt: {
            gte: new Date(now.getTime() - 12 * 60 * 60 * 1000),
            lte: range.end,
          },
        },
        orderBy: { scheduledAt: "asc" },
        select: {
          id: true,
          title: true,
          scheduledAt: true,
          duration: true,
          location: true,
          contact: { select: { id: true, name: true, phoneNumber: true } },
        },
      }),
    ]);

    const nextMeeting =
      upcoming.find(
        (meeting) =>
          meeting.scheduledAt.getTime() + meeting.duration * 60_000 >
          now.getTime(),
      ) ?? null;

    return { calls, conversations, meetingsBooked, nextMeeting };
  }

  /**
   * Per-member performance. An organization's table is for its
   * administrators; a personal view holds the caller's own row, over the
   * same calls as every other block (`buildDashboardFilter`).
   */
  async getAgentPerformance(ctx: DashboardAnalyticsContext) {
    const personal = !ctx.organizationId || ctx.scope === "personal";
    if (!personal && !ctx.isOrgAdmin) return [];

    const { start, end } = dateRange(ctx);

    // The organization or one of its members; personal: the caller's own.
    const { userFilter, orgFilter } = rawOwnerFilters(
      buildDashboardFilter(ctx),
      Prisma.sql`c."userId"`,
      Prisma.sql`c."organizationId"`,
    );
    const campaignFilter = callCampaignSql(ctx, Prisma.sql`c.id`);

    const rows = await this.prisma.$queryRaw<
      {
        userId: string;
        firstName: string | null;
        lastName: string | null;
        total: number;
        answered: number;
        meetings: number;
        sales: number;
        interested: number;
      }[]
    >`
      SELECT
        c."userId" AS "userId",
        u."firstName",
        u."lastName",
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE ${Prisma.raw(isAnsweredCallSql("c"))})::int AS answered,
        COUNT(*) FILTER (WHERE c.outcome = 'meeting_booked')::int AS meetings,
        COUNT(*) FILTER (WHERE c.outcome = 'sale')::int AS sales,
        COUNT(*) FILTER (WHERE c.outcome = 'interested')::int AS interested
      FROM "Call" c
      LEFT JOIN "User" u ON u.id = c."userId"
      WHERE c."startedAt" >= (${start}::timestamptz AT TIME ZONE 'UTC')
        AND c."startedAt" <= (${end}::timestamptz AT TIME ZONE 'UTC')
        AND c."userId" IS NOT NULL
        ${userFilter}
        ${orgFilter}
        ${campaignFilter}
        ${callOutcomeSql(ctx, Prisma.sql`c.outcome`)}
        ${callAgentSql(ctx.aiAgent, Prisma.sql`c.id`, Prisma.sql`c.source`)}
      GROUP BY c."userId", u."firstName", u."lastName"
      ORDER BY sales DESC, meetings DESC, total DESC
    `;

    return rows.map((r) => {
      const total = Number(r.total);
      const answered = Number(r.answered);
      const sales = Number(r.sales);
      const meetings = Number(r.meetings);
      const interested = Number(r.interested);
      return {
        userId: r.userId,
        name:
          [r.firstName, r.lastName].filter(Boolean).join(" ").trim() ||
          "Unknown",
        totalCalls: total,
        answeredCalls: answered,
        meetingsBooked: meetings,
        sales,
        interested,
        conversionRate: answered > 0 ? round((sales / answered) * 100) : 0,
        meetingRate: answered > 0 ? round((meetings / answered) * 100) : 0,
      };
    });
  }
}

function round(n: number): number {
  return parseFloat(n.toFixed(1));
}
