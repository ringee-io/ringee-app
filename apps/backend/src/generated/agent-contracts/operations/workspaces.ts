// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/workspaces.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import { ListWorkspacesShape, SwitchWorkspaceShape } from "../schemas/index";
import { defineOperation } from "./types";

/** Workspaces, identity and discovery. */

export const listWorkspaces = defineOperation({
  id: "workspaces.list",
  matrixId: "WS-1",
  resource: "Workspaces",
  name: "List workspaces",
  title: "Workspaces",
  summary:
    "List the Personal + organization workspaces and which one is active.",
  service: "OrganizationService.listWorkspaces",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "read",
    confirmation: "none",
    idempotency: "safe",
    billing: "none",
  },
  ui: { component: "WorkspaceCard" },
  interfaces: {
    public: {
      status: "excluded",
      reason:
        "An integration key is bound to one workspace (HOOK-007); there is nothing to switch",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "list_workspaces",
        title: "List workspaces",
        description:
          "List the workspaces this user can operate in — their Personal " +
          "account plus every organization they belong to — and which one is " +
          "currently active. Use switch_workspace to change it. Contacts, " +
          "calls, sessions and leads are all scoped to the active workspace.",
        input: ListWorkspacesShape,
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
      commands: ["workspace list"],
      example: "ringee workspace list",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None (payload moved into the service in DP-205)",
  },
});

export const switchWorkspace = defineOperation({
  id: "workspaces.switch",
  matrixId: "WS-2",
  resource: "Workspaces",
  name: "Switch active workspace",
  title: "Switch workspace",
  summary:
    "Switch the active workspace (personal or an organization). No re-login.",
  service: "OrganizationService.setActiveWorkspace",
  policy: {
    workspace: "any",
    authority: "member",
    memberScoped: false,
    sensitivity: "write",
    confirmation: "none",
    idempotency: "natural",
    billing: "none",
  },
  ui: { component: "WorkspaceCard" },
  interfaces: {
    public: {
      status: "excluded",
      reason:
        "An integration key is bound to one workspace (HOOK-007); there is nothing to switch",
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "switch_workspace",
        title: "Switch workspace",
        description:
          "Switch the active workspace. Pass workspaceId 'personal' for the " +
          "user's own account, or an organization id from list_workspaces " +
          "(an exact organization name also works). The change applies to " +
          "every subsequent action — there is no need to re-authenticate. " +
          "Returns the updated workspace list with the new active one " +
          "flagged.",
        input: SwitchWorkspaceShape,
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
      commands: ["workspace use"],
      example: "ringee workspace use <personal|orgId|name>",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const whoAmI = defineOperation({
  id: "workspaces.whoami",
  matrixId: "WS-3",
  resource: "Workspaces",
  name: "Who am I / credential introspection",
  title: "Who am I",
  summary: "The person and workspace a credential acts as.",
  service: "PersonalApiKeyService.describeCaller",
  serviceNote:
    "CLI whoami uses the same account description and also returns key metadata.",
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
      routes: [{ method: "GET", path: "/v1/me" }],
    },
    mcp: {
      status: "available",
      consistent: true,
      tool: {
        name: "who_am_i",
        title: "Who am I",
        description:
          "Return the identity and workspace currently associated with the caller's credential.",
        input: {},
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
      commands: ["whoami"],
      example: "ringee whoami",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "None",
  },
});

export const getCapabilities = defineOperation({
  id: "capabilities.get",
  matrixId: "WS-4",
  resource: "Discovery",
  name: "Capabilities",
  title: "Capabilities",
  summary: "What the Public API supports, as integrations discover it.",
  service: null,
  serviceNote: "public-capabilities.controller (constant)",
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
      routes: [{ method: "GET", path: "/v1/capabilities" }],
    },
    mcp: {
      status: "not_applicable",
      reason: "MCP clients discover tools with tools/list",
    },
    cli: {
      status: "not_applicable",
      reason: "`ringee config check` and `ringee config tools`",
    },
  },
  parity: {
    status: "Aligned",
    oneImplementation: true,
    sensitive: false,
    action: "Treat key set and values as contract (P0)",
  },
});
