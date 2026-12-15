// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/common.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";

/** E.164 phone number, e.g. +14155552671. */
export const E164_REGEX = /^\+[1-9]\d{1,14}$/;

/**
 * An E.164 phone number field. Tool shapes reuse this one instance where the
 * MCP server always did, so the JSON Schema it publishes stays the same.
 */
export const phoneNumber = z
  .string()
  .min(3)
  .max(20)
  .regex(E164_REGEX, "Phone number must be E.164 (e.g. +14155552671).");

export const uuid = z.string().uuid();

/** ISO-8601 datetime with timezone offset, e.g. 2026-05-23T14:30:00-04:00. */
export const isoDateTime = z
  .string()
  .datetime({ offset: true })
  .describe(
    "ISO-8601 datetime with timezone offset (e.g. 2026-05-23T14:30:00-04:00).",
  );

/** A 1-based page number, as every paginated tool takes it. */
export const pageField = z
  .number()
  .int()
  .min(1)
  .optional()
  .describe("1-based page number. Defaults to 1.");

/** The offset of a new list tool fits PostgreSQL even at 100 rows per page. */
export const boundedPageField = z
  .number()
  .int()
  .min(1)
  .max(21_474_837)
  .optional();

/** A page size of at most 50, as the paginated tools take it. */
export const limitField = z
  .number()
  .int()
  .min(1)
  .max(50)
  .optional()
  .describe("Page size. Defaults to 10, max 50.");

// ── Value sets (mirror Prisma enums; published in the MCP schemas) ─────────

/** `enum CallOutcome` in the Prisma schema. */
export const CALL_OUTCOME_VALUES = [
  "meeting_booked",
  "sale",
  "interested",
  "follow_up",
  "callback_scheduled",
  "not_interested",
  "no_answer",
  "no_conversation",
  "voicemail",
  "wrong_number",
  "gatekeeper",
] as const;

/** `enum CallStatus` in the Prisma schema. */
export const CALL_STATUS_VALUES = [
  "pending",
  "ringing",
  "answered",
  "recording",
  "completed",
  "failed",
] as const;

/** `enum CallbackStatus` in the Prisma schema. */
export const CALLBACK_STATUS_VALUES = [
  "scheduled",
  "due",
  "in_progress",
  "completed",
  "missed",
  "cancelled",
] as const;

/** Campaign lifecycle states (mirrors VALID_CAMPAIGN_STATUSES). */
export const CAMPAIGN_STATUS_VALUES = [
  "draft",
  "active",
  "paused",
  "completed",
] as const;

/**
 * `enum CampaignLeadStatus` in the Prisma schema, plus the two aggregate
 * aliases the backend still accepts ("called" = any attempt and still alive,
 * "dead" = given up on).
 */
export const CAMPAIGN_LEAD_STATUS_VALUES = [
  "pending",
  "queued",
  "locked",
  "dialing",
  "in_call",
  "wrap_up",
  "dispositioned",
  "scheduled",
  "completed",
  "exhausted",
  "dnc",
  "called",
  "dead",
] as const;

/** The dashboard overview's preset ranges. */
export const DASHBOARD_RANGE_VALUES = [
  "today",
  "yesterday",
  "7d",
  "30d",
  "this_month",
  "last_month",
] as const;

export const AI_PIPELINE_TYPE_VALUES = [
  "follow_up_recommendations",
  "script_optimization",
  "objection_intelligence",
] as const;

export const PIPELINE_CONTEXT_TYPE_VALUES = [
  "campaign",
  "organization_outside_campaign",
  "personal",
] as const;

export const providerEnum = z.enum(["apollo", "prospeo"]);

export const callOutcomeEnum = z.enum(CALL_OUTCOME_VALUES);

export const calendarProviderEnum = z.enum(["google", "microsoft"]);

export const callStatusEnum = z.enum(CALL_STATUS_VALUES);

export const callbackStatusEnum = z.enum(CALLBACK_STATUS_VALUES);

export const campaignStatusEnum = z.enum(CAMPAIGN_STATUS_VALUES);

export const campaignLeadStatusEnum = z.enum(CAMPAIGN_LEAD_STATUS_VALUES);

/** Sentinel for "calls made outside any campaign". */
export const NO_CAMPAIGN = "none";

/**
 * A campaign filter: a campaign UUID, or the literal "none" to isolate calls
 * that were NOT dialed through a campaign (manual dialer, extension, call
 * sessions, SDK). The MCP tools accept any string here and the server refuses
 * anything else, so the tool shapes do not use it.
 */
export const campaignFilter = z
  .union([uuid, z.literal(NO_CAMPAIGN)])
  .describe('Campaign UUID, or "none" for calls made outside any campaign.');

export const dashboardRangeEnum = z.enum(DASHBOARD_RANGE_VALUES);

export const analyticsBlockEnum = z.enum([
  "kpis",
  "funnel",
  "by-outcome",
  "over-time",
  "best-time-of-day",
  "agents",
]);

/** A calendar day, YYYY-MM-DD. */
export const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD (e.g. 2026-06-02).")
  .describe("Calendar day, YYYY-MM-DD.");

/** Fixed timezone offset, e.g. -04:00. Keeps day boundaries unambiguous. */
export const utcOffset = z
  .string()
  .regex(
    /^[+-]\d{2}:\d{2}$/,
    "utcOffset must look like +HH:MM or -HH:MM (e.g. -04:00).",
  );

export const aiPipelineTypeEnum = z.enum(AI_PIPELINE_TYPE_VALUES);

export const pipelineContextTypeEnum = z.enum(PIPELINE_CONTEXT_TYPE_VALUES);

export const pendingActionStatusEnum = z.enum([
  "pending",
  "completed",
  "dismissed",
  "snoozed",
]);
