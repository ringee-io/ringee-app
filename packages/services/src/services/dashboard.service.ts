import { Injectable } from "@nestjs/common";
import {
  CallOutcome,
  DashboardRepository,
  type DashboardAnalyticsContext,
  type HistoryAgentFilter,
  NO_CAMPAIGN,
} from "@ringee/database";
import { DashboardContext, OwnershipContext } from "@ringee/platform";
import { CallService } from "./call.service";
import { dayWindow, resolveDashboardRange } from "./dashboard-range";
import { MeetingService } from "./meeting.service";
import { byWhoPlacesThem, CallbackService } from "./outbound/callback.service";

export type DashboardWidgetDataType =
  | "kpis"
  | "outcome-funnel"
  | "outcomes-over-time"
  | "best-time-of-day"
  | "calls-by-outcome"
  | "recent-high-value"
  | "upcoming-meetings"
  | "upcoming-callbacks"
  | "agent-performance";

/** What `getDayActivity` reads for one calendar day. */
export interface DayActivityQuery {
  /** YYYY-MM-DD. */
  date: string;
  /** Fixed offset the day is computed in; UTC when omitted. */
  utcOffset?: string;
  /** A campaign id, or "none" for calls outside any campaign. */
  campaignId?: string;
  outcome?: CallOutcome[];
  includeCallbacks?: boolean;
  includeMeetings?: boolean;
  /** Calls to return; 50 when omitted. */
  limit?: number;
  /** Narrows calls and callbacks to one member's rows. */
  memberUserId?: string;
}

@Injectable()
export class DashboardService {
  constructor(
    private repo: DashboardRepository,
    private readonly calls: CallService,
    private readonly callbacks: CallbackService,
    private readonly meetings: MeetingService,
  ) {}

  /**
   * One calendar day of a workspace (DP-205, moved from the MCP adapter): its
   * calls, newest first with their recordings, the callbacks and meetings
   * scheduled in it, and how many of the returned calls reached each outcome.
   * Counts cover the returned page only when `total` exceeds it.
   */
  async getDayActivity(ctx: OwnershipContext, query: DayActivityQuery) {
    const window = dayWindow(query.date, query.utcOffset);
    const memberUserId = query.memberUserId;
    const campaign =
      query.campaignId === NO_CAMPAIGN
        ? { excludeCampaignCalls: true }
        : query.campaignId
          ? { campaignId: query.campaignId }
          : {};

    const [calls, callbacks, meetings] = await Promise.all([
      this.calls.listByOwnerPaginated(ctx, {
        userId: memberUserId,
        page: 1,
        limit: query.limit ?? 50,
        dateFrom: window.start.toISOString(),
        dateTo: window.end.toISOString(),
        outcome: query.outcome,
        ...campaign,
        includePublicRecordings: true,
      }),
      (query.includeCallbacks ?? true)
        ? this.callbacks.listForOwner(
            { userId: ctx.userId, organizationId: ctx.organizationId ?? null },
            {
              scheduledFrom: window.start,
              scheduledTo: window.end,
              limit: 50,
              userId: memberUserId,
              viewerMemberId: memberUserId,
            },
          )
        : Promise.resolve(null),
      (query.includeMeetings ?? true)
        ? this.meetings.listMeetings(ctx, {
            scheduledFrom: window.start,
            scheduledTo: window.end,
            limit: 50,
          })
        : Promise.resolve(null),
    ]);

    const outcomeCounts: Record<string, number> = {};
    for (const call of calls.data) {
      const key = call.outcome ?? "no_outcome";
      outcomeCounts[key] = (outcomeCounts[key] ?? 0) + 1;
    }

    return { window, calls: { ...calls, outcomeCounts }, callbacks, meetings };
  }

  kpis(ctx: DashboardContext) {
    return this.repo.getKpis(ctx);
  }

  async getCallAnalytics(
    owner: OwnershipContext,
    isOrgAdmin: boolean,
    input: {
      scope?: "personal" | "organization";
      memberUserId?: string;
      campaignId?: string;
      outcome?: string;
      range?: string;
      from?: string;
      to?: string;
      utcOffset?: string;
      aiAgent?: HistoryAgentFilter;
      include?: string[];
    },
  ) {
    const ctx: DashboardAnalyticsContext = {
      userId: owner.userId,
      organizationId: owner.organizationId ?? null,
      isOrgAdmin,
      scope:
        input.scope ?? (owner.organizationId ? "organization" : "personal"),
      filterMemberId: isOrgAdmin ? (input.memberUserId ?? null) : null,
      dateRange: resolveDashboardRange(input),
      campaignId: input.campaignId ?? null,
      outcome: input.outcome ?? null,
      aiAgent: input.aiAgent,
    };
    const include = input.include ?? ["kpis", "funnel", "by-outcome"];
    // With an AI voice agent filter the KPIs count callbacks by who places
    // them (CALL-016), which can ask for a shorter period.
    const [kpis, funnel, byOutcome, overTime, bestTimeOfDay, agents] =
      await byWhoPlacesThem(() =>
        Promise.all([
          include.includes("kpis") ? this.repo.getKpis(ctx) : null,
          include.includes("funnel") ? this.repo.getOutcomeFunnel(ctx) : null,
          include.includes("by-outcome")
            ? this.repo.getCallsByOutcome(ctx)
            : null,
          include.includes("over-time")
            ? this.repo.getOutcomesOverTime(ctx)
            : null,
          include.includes("best-time-of-day")
            ? this.repo.getBestTimeOfDay(ctx)
            : null,
          include.includes("agents")
            ? this.repo.getAgentPerformance(ctx)
            : null,
        ]),
      );
    return {
      scope: ctx.scope,
      campaignId: ctx.campaignId,
      outcome: ctx.outcome,
      memberUserId: ctx.filterMemberId,
      ...(kpis && { kpis }),
      ...(funnel && { funnel }),
      ...(byOutcome && { callsByOutcome: byOutcome }),
      ...(overTime && { outcomesOverTime: overTime }),
      ...(bestTimeOfDay && { bestTimeOfDay }),
      ...(agents && { agents }),
    };
  }

  outcomeFunnel(ctx: DashboardContext) {
    return this.repo.getOutcomeFunnel(ctx);
  }

  outcomesOverTime(ctx: DashboardContext) {
    return this.repo.getOutcomesOverTime(ctx);
  }

  bestTimeOfDay(ctx: DashboardContext) {
    return this.repo.getBestTimeOfDay(ctx);
  }

  callsByOutcome(ctx: DashboardContext) {
    return this.repo.getCallsByOutcome(ctx);
  }

  recentHighValueCalls(ctx: DashboardContext, limit = 10): Promise<unknown[]> {
    return this.repo.getRecentHighValueCalls(ctx, limit) as Promise<unknown[]>;
  }

  upcomingMeetings(ctx: DashboardContext, limit = 10) {
    return this.repo.getUpcomingMeetings(ctx, limit);
  }

  upcomingCallbacks(ctx: DashboardContext, limit = 10) {
    return this.repo.getUpcomingCallbacks(ctx, limit);
  }

  agentPerformance(ctx: DashboardContext) {
    return this.repo.getAgentPerformance(ctx);
  }

  /**
   * Returns all data needed by a single widget by type.
   */
  async widget(
    type: DashboardWidgetDataType,
    ctx: DashboardContext,
  ): Promise<unknown> {
    switch (type) {
      case "kpis":
        return this.kpis(ctx);
      case "outcome-funnel":
        return this.outcomeFunnel(ctx);
      case "outcomes-over-time":
        return this.outcomesOverTime(ctx);
      case "best-time-of-day":
        return this.bestTimeOfDay(ctx);
      case "calls-by-outcome":
        return this.callsByOutcome(ctx);
      case "recent-high-value":
        return this.recentHighValueCalls(ctx);
      case "upcoming-meetings":
        return this.upcomingMeetings(ctx);
      case "upcoming-callbacks":
        return this.upcomingCallbacks(ctx);
      case "agent-performance":
        return this.agentPerformance(ctx);
    }
  }
}
