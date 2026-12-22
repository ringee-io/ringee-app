// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/call-sessions.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { ListCallSessionsShape } from "../schemas/index";
import {
  CreateCallSessionShape,
  DeleteCallSessionShape,
  GetCallSessionShape,
  UpdateCallSessionShape,
} from "../schemas/index";
import { defineOperation } from "./types";

/** Call sessions (magic-link dialing queues). */

export const createCallSession = defineOperation({
  id: "sessions.create",
  matrixId: "SS-1",
  resource: "Call sessions",
  name: "Create (magic link)",
  title: "Create call session",
  summary: "Mint a magic-link dialing queue. Generates shareable access.",
  service: "CallSessionService.createSession",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "sensitive",
    confirmation: "human",
    idempotency: "none",
    billing: "none",
  },
  ui: { component: "CallSessionCard" },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Whether an integration key may mint magic-link dialing sessions (bearer links that spend workspace credit)",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "create_call_session",
        title: "Create call session",
        description:
          "Create a Ringee call session: a queue of contacts/phone numbers " +
          "to call. Returns a magic-link URL the user (or a collaborator) " +
          "can open without logging in to dial each contact one by one and " +
          "record outcomes. Phone numbers must be E.164. Provide contactId " +
          "when possible to enrich the UI with name/company. Pass campaignId " +
          "to attribute the session to a campaign. The session belongs to " +
          "the active workspace.",
        input: CreateCallSessionShape,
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
      commands: ["sessions create"],
      example:
        'ringee sessions create --contact <contactId> --title "Tuesday outbound"',
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: true,
    action: "Public only with explicit decision (bearer link)",
  },
});

export const getCallSession = defineOperation({
  id: "sessions.get",
  matrixId: "SS-2",
  resource: "Call sessions",
  name: "Get",
  title: "Get call session",
  summary: "Status, counts and expiry. Never exposes the raw token.",
  service: "CallSessionService.getOwnedSessionWithItems",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: true,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  ui: { component: "CallSessionCard" },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Whether an integration key may mint magic-link dialing sessions (bearer links that spend workspace credit)",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "get_call_session",
        title: "Get call session",
        description:
          "Fetch a call session's safe metadata (status, counts, expiration) " +
          "— does NOT expose the raw magic-link token. Use this to check " +
          "progress or whether a session is still valid.",
        input: GetCallSessionShape,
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
      commands: ["sessions get"],
      example: "ringee sessions get <callSessionId>",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action: "Follows SS-1",
  },
});

export const updateCallSession = defineOperation({
  id: "sessions.update",
  matrixId: "SS-3",
  resource: "Call sessions",
  name: "Update",
  title: "Update call session",
  summary: "Change title/campaign/expiry, or replace the queue pre-call.",
  service: "CallSessionService.updateSession",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "sensitive",
    confirmation: "human",
    idempotency: "natural",
    billing: "none",
  },
  ui: { component: "CallSessionCard" },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Whether an integration key may mint magic-link dialing sessions (bearer links that spend workspace credit)",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "update_call_session",
        title: "Update call session",
        description:
          "Update an existing call session. You can change the title, swap " +
          "the campaign, extend the expiration, update metadata, or replace " +
          "the contact queue (only if no calls have started yet). Pass " +
          "campaignId=null to detach the campaign.",
        input: UpdateCallSessionShape,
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
      commands: ["sessions update"],
      example: 'ringee sessions update <callSessionId> --title "Renamed"',
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action: "Follows SS-1",
  },
});

export const revokeCallSession = defineOperation({
  id: "sessions.revoke",
  matrixId: "SS-4",
  resource: "Call sessions",
  name: "Revoke",
  title: "Revoke call session",
  summary: "Revoke the magic link immediately. History is preserved.",
  service: "CallSessionService.revokeSession",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "destructive",
    confirmation: "human",
    idempotency: "natural",
    billing: "none",
  },
  ui: { component: "CallSessionCard" },
  interfaces: {
    public: {
      status: "deferred",
      decision: "D-10",
      reason:
        "Whether an integration key may mint magic-link dialing sessions (bearer links that spend workspace credit)",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "delete_call_session",
        title: "Revoke call session",
        description:
          "Revoke a call session. Past calls are preserved (no destructive " +
          "delete) but the session is marked revoked and all active " +
          "magic-link tokens stop working immediately.",
        input: DeleteCallSessionShape,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    },
    cli: {
      status: "available",
      consistent: true,
      commands: ["sessions revoke"],
      example: "ringee sessions revoke <callSessionId> --yes",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: true,
    action: "Follows SS-1",
  },
});

export const listCallSessions = defineOperation({
  id: "sessions.list",
  matrixId: "SS-5",
  resource: "Call sessions",
  name: "List",
  title: "List call sessions",
  summary: "The workspace's call sessions.",
  service: "CallSessionService.listForOwner",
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
      reason:
        "Whether an integration key may mint magic-link dialing sessions (bearer links that spend workspace credit)",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_call_sessions",
        title: "List call sessions",
        description:
          "List visible call sessions with their statuses and expiry times.",
        input: ListCallSessionsShape,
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
      commands: ["sessions list"],
      example: "ringee sessions list --status ready",
    },
  },
  parity: {
    status: "Partially aligned",
    oneImplementation: true,
    sensitive: false,
    action: "The Public API remains pending D-10.",
  },
});
