// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/calls.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { GetCallShape, SearchCallsShape } from "../schemas/index";
import {
  ListCallsShape,
  ListDispositionsShape,
  LogCallOutcomeShape,
} from "../schemas/index";
import { defineOperation } from "./types";

/** Calls: history, recordings, outcomes, dispositions and dialing. */

export const listCalls = defineOperation({
  id: "calls.list",
  matrixId: "CL-1",
  resource: "Calls",
  name: "List call history",
  title: "List calls",
  summary:
    "List calls with full detail — outcome, transcription and recording URL. Filter by contact, outcome, status or date.",
  service: "CallService.listByOwnerPaginated",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  ui: { component: "CallListCard" },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/calls" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      additionalTools: [
        {
          name: "search_calls",
          action: "calls.search",
          cliExample: "ringee calls list --agent any",
          title: "Search calls",
          description:
            "List calls like list_calls, with one more filter: agentId keeps " +
            "the calls of one AI voice agent, of any AI voice agent, or only " +
            "people's calls. Use it when the question depends on who made " +
            "the calls. Read-only and spends no credits.",
          input: SearchCallsShape,
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        },
      ],
      tool: {
        name: "list_calls",
        title: "List calls",
        description:
          "List the user's (or organization's) calls with their FULL detail: " +
          "who was called, direction, status, when it happened, how long it " +
          "lasted, the logged outcome and note, plus the call transcription " +
          "and the recording URL when available. Filter by contactId " +
          "(resolve it with search_contacts first), outcome, status, " +
          "campaign (campaignId='none' isolates calls made outside any " +
          "campaign), or a created-at date range. Newest first. Read-only " +
          "and spends no credits. Cost and low-level telephony fields are " +
          "intentionally not returned.",
        input: ListCallsShape,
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
      commands: ["calls list"],
      example: "ringee calls list --agent any",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action:
      "Public list responses keep their existing summary shape. Use search_calls for the AI agent filter in MCP.",
  },
});

export const listDispositions = defineOperation({
  id: "dispositions.list",
  matrixId: "CL-5",
  resource: "Calls",
  name: "List dispositions",
  title: "List dispositions",
  summary:
    "List the workspace's own dispositions (e.g. 'Demo booked') and the canonical outcome each maps to.",
  service: "DispositionService.listActive",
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
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/dispositions" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_dispositions",
        title: "List dispositions",
        description:
          "List the workspace's dispositions — the outcomes its people pick " +
          "after a call, such as 'Demo booked' or 'Wrong person' — each with " +
          "the canonical outcome it maps to. Pass an id to log_call_outcome " +
          "as dispositionId. isDefault marks the ones the dialer offers by " +
          "default. Read-only.",
        input: ListDispositionsShape,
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
      commands: ["dispositions list"],
      example: "ringee dispositions list",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const logCallOutcome = defineOperation({
  id: "outcomes.log",
  matrixId: "CL-4",
  resource: "Calls",
  name: "Log outcome / disposition",
  title: "Log call outcome",
  summary:
    "Record how a past call went: one of the workspace's dispositions, or a canonical outcome.",
  service: "MeetingService.updateCallOutcome",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  emits: ["call.outcome.updated"],
  ui: { component: "CallOutcomeCard" },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Integration principals writing outcomes, and loops with `call.outcome.updated` triggers",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "log_call_outcome",
        title: "Log call outcome",
        description:
          "Record the outcome of a past call (e.g. meeting_booked, " +
          "interested, voicemail). Use after the user describes how a call " +
          "went. Pass a dispositionId from list_dispositions to record one " +
          "of the workspace's own dispositions — the outcome is then the one " +
          "it maps to — or a canonical outcome. The call must belong to the " +
          "current user/organization.",
        input: LogCallOutcomeShape,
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
      commands: ["outcomes log"],
      example:
        'ringee outcomes log <callId> meeting_booked --note "Demo Friday"',
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action: "Public only after loop/authority decision (P4-C)",
  },
});

export const getCall = defineOperation({
  id: "calls.get",
  matrixId: "CL-2",
  resource: "Calls",
  name: "Get one call (event-shaped detail)",
  title: "Get call",
  summary: "One call, shaped like the call events.",
  service: "CustomIntegrationOutboundService.getCallDetail",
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
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/calls/:callId" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "get_call",
        title: "Get call",
        description:
          "Read one call by id, including its outcome, recording and transcript when available.",
        input: GetCallShape,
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
      commands: ["calls get"],
      example: "ringee calls get <callId>",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const getRecording = defineOperation({
  id: "calls.recording",
  matrixId: "CL-3",
  resource: "Calls",
  name: "Recording",
  title: "Call recording",
  summary: "The recording of one call.",
  service: "RecordingService.getPlaybackAudio",
  serviceNote:
    "REST streams the file; MCP returns the shareable reference from callRecordingData",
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
      status: "available",
      consistent: true,
      routes: [{ method: "GET", path: "/v1/calls/:callId/recording" }],
    },
    mcp: {
      status: "available",
      consistent: false,
      gap: "Recording URL inside list_calls results; no dedicated read",
      embeddedIn: "list_calls",
    },
    cli: { status: "missing", plan: "P4-A" },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: false,
    sensitive: true,
    action:
      "Shareable reference aligned (DP-103); dedicated MCP/CLI read (P4-A)",
  },
});

export const dialerLink = defineOperation({
  id: "calls.dialerLink",
  matrixId: "CL-6",
  resource: "Calls",
  name: "Human call via dialer link",
  title: "Dialer link",
  summary:
    "Hand a call to a person's device through a dialer link; never dialed server-side.",
  service: null,
  serviceNote: "click-to-call service",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "sensitive",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "POST", path: "/integrations/custom/click-to-call" }],
    },
    mcp: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Whether to restore a human-dial operation after `start_call` was retired",
    },
    cli: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Whether to restore a human-dial operation after `start_call` was retired",
    },
  },
  parity: {
    status: "Inconsistent",
    oneImplementation: true,
    sensitive: true,
    action: "Decide whether MCP and CLI can create dialer links (P4-C)",
  },
});

export const shareCall = defineOperation({
  id: "calls.share",
  matrixId: "CL-7",
  resource: "Calls",
  name: "Share link (CALL-017)",
  title: "Share call",
  summary: "Create a public share link to a call's recording and transcript.",
  service: "CallShareService.create",
  serviceNote: "CALL-017",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "sensitive",
    confirmation: "none",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "excluded",
      reason:
        "Share links are unauthenticated public links to a recording and transcript (CALL-017): a person decides each one",
    },
    mcp: {
      status: "excluded",
      reason:
        "Share links are unauthenticated public links to a recording and transcript (CALL-017): a person decides each one",
    },
    cli: {
      status: "excluded",
      reason:
        "Share links are unauthenticated public links to a recording and transcript (CALL-017): a person decides each one",
    },
  },
  parity: {
    status: "Intentionally excluded",
    oneImplementation: true,
    sensitive: false,
    action: "Revisit only with an explicit decision",
  },
});

export const hangUpCall = defineOperation({
  id: "calls.hangUp",
  matrixId: "CL-8",
  resource: "Calls",
  name: "Hang up a live call",
  title: "Hang up",
  summary: "End a live call.",
  service: null,
  serviceNote: "No programmable owner",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "destructive",
    confirmation: "human",
    idempotency: "none",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "excluded",
      reason: "No programmable owner exists; needs telephony design",
    },
    mcp: {
      status: "excluded",
      reason: "No programmable owner exists; needs telephony design",
    },
    cli: {
      status: "excluded",
      reason: "No programmable owner exists; needs telephony design",
    },
  },
  parity: {
    status: "Intentionally excluded",
    oneImplementation: true,
    sensitive: false,
    action: "Future, needs telephony design",
  },
});
