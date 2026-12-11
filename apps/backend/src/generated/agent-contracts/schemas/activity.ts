// GENERATED FILE — do not edit.
// Source: packages/agent/src/schemas/activity.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { z } from "zod";
import {
  CALL_OUTCOME_VALUES,
  CALL_STATUS_VALUES,
  CALLBACK_STATUS_VALUES,
  limitField,
  boundedPageField,
  pageField,
} from "./common";

/**
 * Call activity tool inputs: calls, outcomes, dispositions, callbacks and meetings.
 *
 * Each `…Shape` is the input the MCP server registers for one tool (DP-203):
 * the backend compiles a generated copy of this file, so the JSON Schema MCP
 * clients receive comes from here. The CLI and the ChatGPT app validate with
 * the `…Schema` object built from the same shape. Changing a shape changes the
 * published MCP contract: add, never rename or tighten
 * (docs/developer-platform/COMPATIBILITY.md).
 */

export const ListCallsShape = {
  contactId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Filter to a single contact's calls. Resolve the contactId with " +
        "search_contacts first when the user names a person.",
    ),
  outcome: z
    .array(z.enum(CALL_OUTCOME_VALUES))
    .min(1)
    .optional()
    .describe(
      'Only return calls whose logged outcome is one of these (e.g. ["sale","interested"]).',
    ),
  status: z
    .array(z.enum(CALL_STATUS_VALUES))
    .min(1)
    .optional()
    .describe(
      'Only return calls in these states (e.g. ["completed"]). Most past calls are "completed".',
    ),
  dateFrom: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe(
      "ISO-8601 datetime (with timezone). Only calls created at or after this.",
    ),
  dateTo: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe(
      "ISO-8601 datetime (with timezone). Only calls created at or before this.",
    ),
  campaignId: z
    .string()
    .optional()
    .describe(
      "Only calls dialed in this campaign (UUID), or the literal 'none' for " +
        "calls made OUTSIDE any campaign (manual dialer, extension, call " +
        "sessions, SDK). Omit for every call.",
    ),
  page: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("1-based page number. Defaults to 1."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("Page size. Defaults to 10, max 50."),
};

export const LogCallOutcomeShape = {
  callId: z
    .string()
    .uuid()
    .describe("UUID of the call whose outcome should be recorded."),
  outcome: z
    .enum(CALL_OUTCOME_VALUES)
    .optional()
    .describe(
      "Canonical outcome for the call. Pick the most specific value. " +
        "Required unless dispositionId is given.",
    ),
  dispositionId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "A workspace disposition from list_dispositions (e.g. 'Demo booked'). " +
        "When given, the call's outcome is the disposition's canonical " +
        "outcome and any outcome sent with it is ignored.",
    ),
  outcomeNote: z
    .string()
    .max(2000)
    .optional()
    .describe("Free-text follow-up note. Visible in the call detail view."),
};

export const ListDispositionsShape = {};

/** The History screen's AI voice agent filter. */
export const historyAgent = z.union([z.uuid(), z.enum(["any", "none"])]);

export const SearchCallsShape = {
  ...ListCallsShape,
  campaignId: z.union([z.uuid(), z.literal("none")]).optional(),
  agentId: historyAgent
    .optional()
    .describe(
      "AI voice agent id, any AI voice agent, or none for people's calls.",
    ),
  page: boundedPageField,
  outcome: ListCallsShape.outcome
    .unwrap()
    .max(CALL_OUTCOME_VALUES.length)
    .optional(),
  status: ListCallsShape.status
    .unwrap()
    .max(CALL_STATUS_VALUES.length)
    .optional(),
};

export const GetCallShape = { callId: z.uuid() };

export const CreateCallbackShape = {
  contactId: z
    .string()
    .uuid()
    .describe("UUID of the contact who should be called back."),
  scheduledAt: z
    .string()
    .datetime({ offset: true })
    .describe(
      "ISO-8601 datetime (with timezone) when the callback should fire. " +
        "Must be in the future.",
    ),
  callId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Optional UUID of the source call this callback originated from.",
    ),
  note: z
    .string()
    .max(500)
    .optional()
    .describe("Optional reminder note for the user — e.g. talking points."),
};

export const ListCallbacksShape = {
  status: z
    .enum(CALLBACK_STATUS_VALUES)
    .optional()
    .describe("Only callbacks in this state. Omit for all of them."),
  page: pageField,
  limit: limitField,
};

export const CallbackIdShape = { callbackId: z.uuid() };

export const RescheduleCallbackShape = {
  ...CallbackIdShape,
  scheduledAt: z.iso
    .datetime({ offset: true })
    .describe("New future time for the callback."),
};

export const MeetingIdShape = { meetingId: z.uuid() };

export const ListMeetingsShape = {
  status: z
    .enum(["scheduled", "completed", "cancelled", "rescheduled"])
    .optional(),
  calendarId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  search: z.string().trim().max(100).optional(),
  page: boundedPageField,
  limit: limitField,
};

export const ScheduleMeetingShape = {
  contactId: z
    .string()
    .uuid()
    .describe("UUID of the contact the meeting is with."),
  scheduledAt: z
    .string()
    .datetime({ offset: true })
    .describe("ISO-8601 datetime (with timezone) when the meeting starts."),
  title: z
    .string()
    .max(200)
    .optional()
    .describe("Meeting title shown in calendars and reminders."),
  duration: z
    .number()
    .int()
    .min(5)
    .max(480)
    .optional()
    .describe("Meeting duration in minutes. Defaults to 30."),
  location: z
    .string()
    .max(500)
    .optional()
    .describe("Physical address or video-call URL."),
  notes: z
    .string()
    .max(2000)
    .optional()
    .describe("Optional agenda / preparation notes."),
  attendeeEmail: z
    .string()
    .email()
    .optional()
    .describe(
      "External attendee email. When provided and a calendar is connected, " +
        "the invite is delivered through the user's Google/Microsoft calendar.",
    ),
  calendarProvider: z
    .enum(["google", "microsoft"])
    .optional()
    .describe(
      "Force a specific calendar integration. Defaults to whichever is connected.",
    ),
  calendarId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "UUID of the Ringee calendar to book on. Omit to use the workspace's global calendar. " +
        "The calendar decides the available hours, time zone and capacity.",
    ),
  callId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Optional UUID of the call this meeting was booked from. Sets the call outcome to meeting_booked.",
    ),
};

export const ListCallsSchema = z.object(ListCallsShape);
export const LogCallOutcomeSchema = z.object(LogCallOutcomeShape);
export const ListDispositionsSchema = z.object(ListDispositionsShape);
export const CreateCallbackSchema = z.object(CreateCallbackShape);
export const ListCallbacksSchema = z.object(ListCallbacksShape);
export const ScheduleMeetingSchema = z.object(ScheduleMeetingShape);

export const UpdateMeetingShape = {
  ...MeetingIdShape,
  scheduledAt: ScheduleMeetingShape.scheduledAt.optional(),
  duration: ScheduleMeetingShape.duration,
  title: ScheduleMeetingShape.title,
  location: ScheduleMeetingShape.location,
  notes: ScheduleMeetingShape.notes,
};

export const CancelMeetingShape = {
  ...MeetingIdShape,
  confirm: z.literal(true),
};

export type ListCallsInput = z.infer<typeof ListCallsSchema>;
export type LogCallOutcomeInput = z.infer<typeof LogCallOutcomeSchema>;
export type ListDispositionsInput = z.infer<typeof ListDispositionsSchema>;
export type CreateCallbackInput = z.infer<typeof CreateCallbackSchema>;
export type ListCallbacksInput = z.infer<typeof ListCallbacksSchema>;
export type ScheduleMeetingInput = z.infer<typeof ScheduleMeetingSchema>;

export const SearchCallsSchema = z.object(SearchCallsShape);
export const GetCallSchema = z.object(GetCallShape);
export const CallbackIdSchema = z.object(CallbackIdShape);
export const RescheduleCallbackSchema = z.object(RescheduleCallbackShape);
export const ListMeetingsSchema = z.object(ListMeetingsShape);
export const MeetingIdSchema = z.object(MeetingIdShape);
export const UpdateMeetingSchema = z.object(UpdateMeetingShape);
export const CancelMeetingSchema = z.object(CancelMeetingShape);
