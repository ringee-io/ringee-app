// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/analytics.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";
import { historyAgent } from "./activity";
import { CALL_OUTCOME_VALUES, DASHBOARD_RANGE_VALUES } from "./common";

/**
 * Analytics tool inputs: dashboard overview numbers and one day of activity.
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

/** YYYY-MM-DD calendar day. */
const calendarDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD (e.g. 2026-06-02).");

export const GetCallAnalyticsShape = {
  range: z
    .enum(DASHBOARD_RANGE_VALUES)
    .optional()
    .describe(
      "Preset window. Ignored when from/to are given. Defaults to the backend's " +
        "own default (last 30 days).",
    ),
  from: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe("Custom window start (ISO-8601). Must be paired with `to`."),
  to: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe("Custom window end (ISO-8601). Must be paired with `from`."),
  campaignId: z
    .string()
    .optional()
    .describe(
      "Restrict to one campaign (UUID), or pass the literal 'none' for calls " +
        "made OUTSIDE any campaign. Omit to cover every call.",
    ),
  outcome: z
    .enum(CALL_OUTCOME_VALUES)
    .optional()
    .describe("Restrict every metric to calls with this outcome."),
  scope: z
    .enum(["personal", "organization"])
    .optional()
    .describe(
      "'personal' counts only your own calls; 'organization' covers the whole " +
        "workspace. Defaults to organization when an org is active.",
    ),
  memberUserId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Narrow org-wide numbers to one member (organization admins only).",
    ),
  include: z
    .array(
      z.enum([
        "kpis",
        "funnel",
        "by-outcome",
        "over-time",
        "best-time-of-day",
        "agents",
      ]),
    )
    .min(1)
    .optional()
    .describe(
      'Which blocks to compute. Defaults to ["kpis","funnel","by-outcome"].',
    ),
};

export const GetDayActivityShape = {
  date: calendarDay.describe(
    "The calendar day to report on, YYYY-MM-DD (e.g. 2026-06-02).",
  ),
  utcOffset: z
    .string()
    .regex(
      /^[+-]\d{2}:\d{2}$/,
      "utcOffset must look like +HH:MM or -HH:MM (e.g. -04:00).",
    )
    .optional()
    .describe(
      "Timezone offset the day boundaries are computed in. Defaults to +00:00 " +
        "(UTC). Pass the user's offset so 'yesterday' means their yesterday.",
    ),
  campaignId: z
    .string()
    .optional()
    .describe(
      "Restrict the calls to one campaign (UUID), or 'none' for calls outside " +
        "any campaign. Omit for everything.",
    ),
  outcome: z
    .array(z.enum(CALL_OUTCOME_VALUES))
    .min(1)
    .optional()
    .describe("Only calls whose logged outcome is one of these."),
  includeCallbacks: z
    .boolean()
    .optional()
    .describe("Include callbacks scheduled for that day. Default true."),
  includeMeetings: z
    .boolean()
    .optional()
    .describe("Include meetings scheduled for that day. Default true."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Max calls to return. Defaults to 50."),
};

export const QueryCallAnalyticsShape = {
  ...GetCallAnalyticsShape,
  campaignId: z.union([z.uuid(), z.literal("none")]).optional(),
  utcOffset: z
    .string()
    .regex(/^[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)$/)
    .optional()
    .describe("UTC offset for presets, such as -04:00."),
  agentId: historyAgent
    .optional()
    .describe(
      "AI voice agent id, any AI voice agent, or none for people's calls.",
    ),
};

export const GetCallAnalyticsSchema = z.object(GetCallAnalyticsShape);
export const GetDayActivitySchema = z.object(GetDayActivityShape);

export type GetCallAnalyticsInput = z.infer<typeof GetCallAnalyticsSchema>;
export type GetDayActivityInput = z.infer<typeof GetDayActivitySchema>;

export const QueryCallAnalyticsSchema = z.object(QueryCallAnalyticsShape);
