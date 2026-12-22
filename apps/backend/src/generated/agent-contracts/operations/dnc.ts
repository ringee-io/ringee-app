// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/dnc.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { CheckDncShape } from "../schemas/index";
import {
  AddToDncShape,
  ListDncShape,
  RemoveFromDncShape,
} from "../schemas/index";
import { defineOperation } from "./types";

/** Do-not-call (DNC) suppression. */

export const listDnc = defineOperation({
  id: "dnc.list",
  matrixId: "DN-1",
  resource: "DNC",
  name: "List",
  title: "List DNC",
  summary: "Numbers suppressed for this workspace, with reason and source.",
  service: "ComplianceService.listDNC",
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
      routes: [{ method: "GET", path: "/v1/dnc" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_dnc",
        title: "List DNC entries",
        description:
          "List the numbers on the active workspace's do-not-call list, " +
          "newest first, with the reason and how they got there (manual, " +
          "disposition or import). Pass search to check a specific number. " +
          "Read-only.",
        input: ListDncShape,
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
      commands: ["dnc list"],
      example: "ringee dnc list --search 415",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const addToDnc = defineOperation({
  id: "dnc.add",
  matrixId: "DN-3",
  resource: "DNC",
  name: "Add numbers",
  title: "Add to DNC",
  summary:
    "Suppress one or more numbers — every future dial to them is blocked.",
  service: "ComplianceService.addNumbersToDNC",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  emits: ["dnc.created"],
  interfaces: {
    public: {
      status: "available",
      consistent: true,
      routes: [{ method: "POST", path: "/v1/dnc" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "add_to_dnc",
        title: "Add to DNC",
        description:
          "Suppress one or more phone numbers: every future dial to them " +
          "from this workspace is blocked. Numbers must be E.164. Numbers " +
          "already suppressed are reported as duplicates, not re-added. Use " +
          "this whenever someone asks not to be contacted again.",
        input: AddToDncShape,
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
      commands: ["dnc add"],
      example: 'ringee dnc add +14155552671 --reason "asked not to be called"',
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: true,
    action: "None",
  },
});

export const removeFromDnc = defineOperation({
  id: "dnc.remove",
  matrixId: "DN-4",
  resource: "DNC",
  name: "Remove a number",
  title: "Remove from DNC",
  summary:
    "Release a number so it can be dialed again. Undoes a compliance suppression.",
  service: "ComplianceService.removeFromDNCByPhone",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "destructive",
    confirmation: "flag",
    idempotency: "natural",
    billing: "none",
  },
  interfaces: {
    public: {
      status: "excluded",
      reason:
        "Releasing a compliance suppression stays with a person or a confirmed agent (MCP and the CLI require `confirm`)",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "remove_from_dnc",
        title: "Remove from DNC",
        description:
          "Release a number from the do-not-call list so it can be dialed " +
          "again. DESTRUCTIVE for compliance: only do this when the user " +
          "explicitly asked for that specific number. Requires confirm=true. " +
          "Confirm the number with list_dnc first and read it back to the " +
          "user.",
        input: RemoveFromDncShape,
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
      commands: ["dnc remove"],
      example: "ringee dnc remove +14155552671 --yes",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: false,
    sensitive: true,
    action: "Keep out of Public unless decided",
  },
});

export const checkDnc = defineOperation({
  id: "dnc.check",
  matrixId: "DN-2",
  resource: "DNC",
  name: "Check one number",
  title: "Check DNC",
  summary: "Whether one number is suppressed.",
  service: "ComplianceService.findOnDNC",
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
      routes: [{ method: "GET", path: "/v1/dnc/check" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "check_dnc",
        title: "Check DNC",
        description:
          "Check if a single E.164 phone number is suppressed in this workspace.",
        input: CheckDncShape,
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
      commands: ["dnc check"],
      example: "ringee dnc check +14155552671",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});
