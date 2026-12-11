// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/callbacks.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { CreateCallbackShape, ListCallbacksShape } from "../schemas/index";
import { defineOperation } from "./types";

/** Callbacks. */

export const createCallback = defineOperation({
  id: "callbacks.create",
  matrixId: "CB-2",
  resource: "Callbacks",
  name: "Create",
  title: "Create callback",
  summary: "Schedule a reminder to call a contact back.",
  service: "CallbackService.scheduleFromContact",
  serviceNote: "CallbackService.scheduleFromContact (+ `callback.created`)",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  emits: ["callback.created"],
  ui: { component: "CallbackCard" },
  interfaces: {
    public: { status: "missing", plan: "P4-B" },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "create_callback",
        title: "Schedule callback",
        description:
          "Schedule a reminder to call a contact back at a specific future " +
          "time. Creates a callback task and a reminder. Returns the " +
          "callback id and scheduled time.",
        input: CreateCallbackShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["callbacks create"],
      example: "ringee callbacks create <contactId> 2026-06-02T15:00:00-04:00",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: false,
    sensitive: false,
    action: "Move future-time rule into service; Public (P4-B)",
  },
});

export const listCallbacks = defineOperation({
  id: "callbacks.list",
  matrixId: "CB-1",
  resource: "Callbacks",
  name: "List",
  title: "List callbacks",
  summary:
    "Scheduled callbacks soonest first, with contact and originating campaign.",
  service: "CallbackService.listForOwner",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  ui: { component: "CallbackCard" },
  interfaces: {
    public: { status: "missing", plan: "P4-B" },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_callbacks",
        title: "List callbacks",
        description:
          "List scheduled callbacks (call-back reminders) for the active " +
          "workspace, soonest first, with the contact and the campaign they " +
          "came from. Filter by status — 'scheduled' and 'due' are the ones " +
          "still owed. Read-only.",
        input: ListCallbacksShape,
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
      commands: ["callbacks list"],
      example: "ringee callbacks list --status scheduled",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: false,
    sensitive: true,
    action: "Member scope aligned (DP-101); Public read (P4-B)",
  },
});

export const cancelCallback = defineOperation({
  id: "callbacks.cancel",
  matrixId: "CB-3",
  resource: "Callbacks",
  name: "Cancel",
  title: "Cancel callback",
  summary: "Cancel a scheduled callback.",
  service: "CallbackService.cancel",
  serviceNote:
    "Dashboard only; the controller checks ownership before calling it",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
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
    action: "Add to all three (P4-B); requested by an existing CLI integrator",
  },
});

export const rescheduleCallback = defineOperation({
  id: "callbacks.reschedule",
  matrixId: "CB-4",
  resource: "Callbacks",
  name: "Reschedule",
  title: "Reschedule callback",
  summary: "Move a scheduled callback to another time.",
  service: "CallbackService.reschedule",
  serviceNote:
    'Dashboard only; "must be in the future" is checked in the controller',
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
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
    action: "Add to all three (P4-B); requested by an existing CLI integrator",
  },
});

export const completeCallback = defineOperation({
  id: "callbacks.complete",
  matrixId: "CB-5",
  resource: "Callbacks",
  name: "Complete",
  title: "Complete callback",
  summary: "Mark a callback as done.",
  service: "CallbackService.markCompleted",
  serviceNote: "Dashboard only",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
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
