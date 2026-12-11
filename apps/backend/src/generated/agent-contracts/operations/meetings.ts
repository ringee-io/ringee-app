// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/meetings.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { ScheduleMeetingShape } from "../schemas/index";
import { defineOperation } from "./types";

/** Meetings. */

export const scheduleMeeting = defineOperation({
  id: "meetings.schedule",
  matrixId: "MT-1",
  resource: "Meetings",
  name: "Schedule",
  title: "Schedule meeting",
  summary:
    "Book a meeting on a Ringee calendar; syncs to that calendar's connected account when it has one.",
  service: "MeetingService.createMeeting",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  emits: ["meeting.created"],
  ui: { component: "MeetingCard" },
  interfaces: {
    public: { status: "missing", plan: "P4-B" },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "schedule_meeting",
        title: "Schedule meeting",
        description:
          "Book a meeting with a contact on a Ringee calendar. Omit " +
          "calendarId to use the workspace's global calendar. When that " +
          "calendar has a Google/Microsoft account connected, the event is " +
          "synced and a Meet/Teams link is generated. Provide attendeeEmail " +
          "to send a calendar invite.",
        input: ScheduleMeetingShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["meetings schedule"],
      example:
        'ringee meetings schedule <contactId> 2026-06-03T10:00:00-04:00 --title "Intro"',
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action: "Public route (P4-B)",
  },
});

export const listMeetings = defineOperation({
  id: "meetings.list",
  matrixId: "MT-2",
  resource: "Meetings",
  name: "List / get",
  title: "Meetings",
  summary: "List meetings and read one.",
  service: "MeetingService.listMeetings",
  serviceNote: "MeetingService.getMeetingById reads one",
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
    public: { status: "missing", plan: "P4-A" },
    mcp: {
      status: "available",
      consistent: false,
      gap: "Meetings only inside get_day_activity",
      embeddedIn: "get_day_activity",
    },
    cli: { status: "missing", plan: "P4-A" },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Add reads to all three (P4-A)",
  },
});

export const updateMeeting = defineOperation({
  id: "meetings.update",
  matrixId: "MT-3",
  resource: "Meetings",
  name: "Update / cancel",
  title: "Update or cancel meeting",
  summary: "Change or cancel a booked meeting.",
  service: "MeetingService.updateMeeting",
  serviceNote: "MeetingService.cancelMeeting cancels",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  interfaces: {
    public: { status: "missing", plan: "P4-B" },
    mcp: { status: "missing", plan: "P4-B" },
    cli: { status: "missing", plan: "P4-B" },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Add to all three (P4-B)",
  },
});

export const meetingAvailability = defineOperation({
  id: "meetings.availability",
  matrixId: "MT-4",
  resource: "Meetings",
  name: "Bookable availability",
  title: "Bookable availability",
  summary: "Free slots on a Ringee calendar.",
  service: "CalendarService.getBookableSlots",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
    mcp: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
    cli: {
      status: "deferred",
      decision: "Product priority (no decision ID yet)",
      reason: "Owner decision on priority",
    },
  },
  parity: {
    status: "Missing",
    oneImplementation: true,
    sensitive: false,
    action: "Owner decision",
  },
});
