// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/analytics.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { QueryCallAnalyticsShape } from "../schemas/index";
import {
  GetCallAnalyticsShape,
  GetDayActivityShape,
} from "../schemas/index";
import { defineOperation } from "./types";

/** Analytics: the dashboard overview and one day of activity. */

export const getCallAnalytics = defineOperation({
  id: "analytics.calls",
  matrixId: "AN-1",
  resource: "Analytics",
  name: "Call KPIs (dashboard overview)",
  title: "Call analytics",
  summary:
    'The dashboard overview numbers. campaignId="none" isolates calls outside campaigns.',
  service: "DashboardService.getCallAnalytics",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason: "Which aggregates an integration may read",
    },
    mcp: {
      status: "available",
      consistent: true,
      additionalTools: [
        {
          name: "query_call_analytics",
          action: "analytics.queryCalls",
          cliExample:
            "ringee analytics calls --range today --utc-offset -04:00 --agent any",
          title: "Query call analytics",
          description:
            "Call volume, answer rate, outcomes and conversion/meeting rates " +
            "by who made the calls: agentId restricts them to one AI voice " +
            "agent, any AI voice agent or people's calls. With utcOffset, " +
            "date presets follow the user's day instead of UTC's. Rates are " +
            "already percentages (0-100). Read-only.",
          input: QueryCallAnalyticsShape,
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        },
      ],
      tool: {
        name: "get_call_analytics",
        title: "Call analytics",
        description:
          "The numbers behind the Ringee dashboard overview: call volume, " +
          "answer rate, outcome counts, conversion/meeting rates, average " +
          "duration, the outcome funnel and the per-outcome breakdown. " +
          "Optional blocks add the day-by-day trend, the best time of day " +
          "and the per-agent table. campaignId='none' restricts everything " +
          "to calls made OUTSIDE any campaign (manual dialer, extension, " +
          "call sessions, SDK); a campaign UUID restricts to that campaign; " +
          "omit it for all calls. Rates are already percentages (0-100). " +
          "Read-only.",
        input: GetCallAnalyticsShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["analytics calls"],
      example:
        "ringee analytics calls --range today --utc-offset -04:00 --agent any",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action:
      "Public analytics wait for D-10. query_call_analytics adds an offset and agent filter.",
  },
});

export const getDayActivity = defineOperation({
  id: "analytics.day",
  matrixId: "AN-2",
  resource: "Analytics",
  name: "One day's activity",
  title: "Day activity",
  summary:
    "Calls, callbacks and meetings for one calendar day, in the user's UTC offset.",
  service: "DashboardService.getDayActivity",
  serviceNote:
    "Composed in the service since DP-205; the MCP adapter still resolves the member scope",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason: "Which aggregates an integration may read",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "get_day_activity",
        title: "Day activity",
        description:
          "Everything that happened on ONE calendar day: the calls " +
          "placed/received (with outcome, duration and contact), plus the " +
          "callbacks and meetings scheduled for that day. Pass utcOffset " +
          "(e.g. -04:00) so the day means the user's day and not UTC's. " +
          "Filter with campaignId (a UUID, or 'none' for calls outside any " +
          "campaign) and outcome. Read-only.",
        input: GetDayActivityShape,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["analytics day"],
      example: "ringee analytics day 2026-06-02 --offset -04:00",
    },
  },
  parity: {
    status: "Inconsistent",
    oneImplementation: false,
    sensitive: true,
    action:
      "Member scope from the execution context instead of the adapter (P3); Public waits for D-10",
  },
});
