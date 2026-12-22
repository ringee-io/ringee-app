// GENERATED FILE — do not edit.
// Source: packages/agent/src/operations/types.ts. Change it there and run `pnpm contracts:sync`;
// packages/agent/src/contracts/backend-copy.test.ts fails while this copy
// is stale (docs/developer-platform/PROGRESS.md, DP-203).
import type { z } from "zod";

/**
 * The operation catalog (DP-202): every programmable Ringee operation, once,
 * with its contract, its policy and where it is offered — the Public API
 * (`/api/v1`, Custom Integration keys), MCP (personal keys, connector URLs,
 * ChatGPT OAuth) and the `ringee` CLI.
 *
 * It is metadata and tests, never a dispatcher: execution stays in the owning
 * Nest service behind the existing guards. The backend's MCP tools take their
 * name, description, input schema and hints from here (DP-203); the parity
 * matrix, the MCP and CLI references and the OpenAPI document are generated
 * from it (DP-206). See docs/developer-platform/ARCHITECTURE.md §4.2.
 */

export type InterfaceName = "public" | "mcp" | "cli";

export interface OperationPolicy {
  /** Organization-only operations refuse a personal workspace. */
  workspace: "any" | "organization";
  /**
   * The least authority that may run it inside an organization. `admin`
   * operations stay open to a personal workspace's owner (as `OrgAdminGuard`
   * does). The owning service enforces it, not the adapter.
   */
  authority: "member" | "admin";
  /** An organization member's reads are narrowed to their own rows. */
  memberScoped: boolean;
  /** What it does to data, as assistants and people must treat it. */
  sensitivity: "read" | "write" | "sensitive" | "destructive";
  /**
   * How a person confirms it before it runs:
   * - `none`: no confirmation.
   * - `human`: the assistant asks the person first; the CLI wants `--yes`.
   * - `flag`: the input carries `confirm: true` (MCP-003).
   * - `double`: `confirm: true` plus a second value read back to the person,
   *   such as the contact's phone (MCP-002).
   */
  confirmation: "none" | "human" | "flag" | "double";
  /**
   * What a repeat does:
   * - `safe`: nothing (a read).
   * - `natural`: nothing more, by construction (set a value, dedupe by phone).
   * - `key`: nothing more when the client sends the same idempotency key.
   * - `none`: a second effect (a second callback, a second session).
   */
  idempotency: "safe" | "natural" | "key" | "none";
  /**
   * - `ringee_credits`: debits the workspace balance.
   * - `provider_credits`: spends the customer's own enrichment credits.
   * - `provider_allowance`: may draw on the customer's provider allowance, with
   *   no per-item charge Ringee controls.
   */
  billing:
    | "none"
    | "ringee_credits"
    | "provider_credits"
    | "provider_allowance";
}

/** Available on an interface. `consistent: false` is a 🟡 cell. */
export interface AvailableBinding {
  status: "available";
  /** False when the interface offers it partially or with other semantics. */
  consistent: boolean;
  /** What differs from the operation's contract, when `consistent` is false. */
  gap?: string;
}

/** Eligible now, not built (❌). `plan` names the phase or wave. */
export interface MissingBinding {
  status: "missing";
  plan: string;
}

/** Eligible in principle, waiting for an owner decision (⏸). */
export interface DeferredBinding {
  status: "deferred";
  /** The decision it waits for (`D-10`), or why it has none yet. */
  decision: string;
  reason: string;
}

/** Intentionally not offered on that interface (⛔). */
export interface ExcludedBinding {
  status: "excluded";
  reason: string;
}

/** Served by the protocol itself (—), such as MCP `tools/list`. */
export interface NotApplicableBinding {
  status: "not_applicable";
  reason: string;
}

export type UnavailableBinding =
  | MissingBinding
  | DeferredBinding
  | ExcludedBinding
  | NotApplicableBinding;

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface PublicRoute {
  method: HttpMethod;
  /** Under the `/api` prefix, as the router declares it: `/v1/contacts/:id`. */
  path: string;
}

export type PublicBinding =
  | (AvailableBinding & { routes: PublicRoute[] })
  | UnavailableBinding;

/** MCP trust hints. OpenAI's Apps SDK requires the first three explicitly. */
export interface McpToolHints {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/**
 * One MCP tool as clients receive it. The backend registers exactly this
 * (DP-203), so changing any field changes the published MCP contract
 * (`apps/backend/test/contracts/mcp-tools.baseline.json`).
 */
export interface McpToolDefinition {
  name: string;
  /** An additional tool's action and CLI invocation within a shared operation. */
  action?: string;
  cliExample?: string;
  /**
   * `annotations.title`, the name people see when they approve the tool.
   * Anthropic's connector directory refuses a server with an untitled tool.
   */
  title: string;
  description: string;
  /** The raw Zod shape the server validates; its JSON Schema is published. */
  input: z.ZodRawShape;
  annotations: McpToolHints;
}

export type McpBinding =
  /** The operation owns this tool. */
  | (AvailableBinding & {
      tool: McpToolDefinition;
      additionalTools?: Array<
        McpToolDefinition & { action: string; cliExample: string }
      >;
    })
  /** Served inside another operation's tool, or without a tool at all. */
  | (AvailableBinding & { consistent: false; embeddedIn?: string })
  | UnavailableBinding;

export type CliBinding =
  | (AvailableBinding & {
      /** Command paths as commander declares them: `contacts search`. */
      commands: string[];
      /** A complete invocation, printed by `ringee config tools`. */
      example?: string;
    })
  | UnavailableBinding;

export interface Operation {
  /** Stable dotted id, e.g. `contacts.search`. Never renamed. */
  id: string;
  /** The row of docs/developer-platform/PARITY-MATRIX.md, e.g. `CT-1`. */
  matrixId: string;
  resource: string;
  /** The operation as the matrix names it, e.g. `Search / list`. */
  name: string;
  /** Short human title shown by the CLI and the ChatGPT app. */
  title: string;
  /** One-line summary. */
  summary: string;
  /**
   * The owning service method, `Class.method`. A backend test checks that it
   * exists. Null when no single method owns it yet (see `serviceNote`).
   */
  service: string | null;
  /** Context for `service`: what composes it or where it lives today. */
  serviceNote?: string;
  policy: OperationPolicy;
  /** Outbound webhook events (event-spec.ts names) it produces directly. */
  emits?: string[];
  /** The ChatGPT app component that renders its result. */
  ui?: { component?: string };
  interfaces: {
    public: PublicBinding;
    mcp: McpBinding;
    cli: CliBinding;
  };
  /** The parity matrix's cross-interface verdict for this row. */
  parity: {
    status:
      | "Aligned"
      | "Partially aligned"
      | "Inconsistent"
      | "Missing"
      | "Intentionally excluded";
    /** No adapter decides a rule the service should own. */
    oneImplementation: boolean;
    /** Security-, compliance- or money-sensitive (🔒): extra test gates. */
    sensitive: boolean;
    /** What has to happen next. */
    action: string;
  };
}

/** Checks one catalog entry against `Operation`. */
export function defineOperation(operation: Operation): Operation {
  return operation;
}

/** The operation's MCP tool, when it owns one. */
export function mcpToolOf(operation: Operation): McpToolDefinition | null {
  const binding = operation.interfaces.mcp;
  return binding.status === "available" && "tool" in binding
    ? binding.tool
    : null;
}
