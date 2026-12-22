// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/callbacks.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { CallbackIdShape, RescheduleCallbackShape } from "../schemas/index";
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
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "POST", path: "/v1/callbacks" }],
    },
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
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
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
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/callbacks" }],
    },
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
    status: "Aligned",
    oneImplementation: true,
    sensitive: true,
    action: "None",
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
  serviceNote: "Checks workspace and member ownership itself",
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
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "PATCH", path: "/v1/callbacks/:callbackId/cancel" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "cancel_callback",
        title: "Cancel callback",
        description: "Cancel a callback and withdraw its pending reminders.",
        input: CallbackIdShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["callbacks cancel"],
      example: "ringee callbacks cancel <callbackId>",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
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
  serviceNote: "Checks ownership and the future-time rule itself",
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
    public: {
      status: "available",
      consistent: true,
      routes: [
        { method: "PATCH", path: "/v1/callbacks/:callbackId/reschedule" },
      ],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "reschedule_callback",
        title: "Reschedule callback",
        description: "Move a callback to a different future time using its id.",
        input: RescheduleCallbackShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["callbacks reschedule"],
      example:
        "ringee callbacks reschedule <callbackId> 2027-06-02T15:00:00-04:00",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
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
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "PATCH", path: "/v1/callbacks/:callbackId/complete" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "complete_callback",
        title: "Complete callback",
        description:
          "Mark a callback as completed and clear its pending reminders.",
        input: CallbackIdShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["callbacks complete"],
      example: "ringee callbacks complete <callbackId>",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});
