import {
  resolveMemberFilter,
  type CurrentUserData,
  type OwnershipContext,
} from "./ownership.types";

/**
 * Who is acting, with what authority and through which surface (DP-201,
 * docs/developer-platform/ARCHITECTURE.md §4.1).
 *
 * An additive extension of `OwnershipContext`: the workspace is still
 * `userId` + `organizationId`. An adopting service reads the principal,
 * authority and member scope here. Other services continue to receive
 * `toOwnershipContext(ctx)`.
 *
 * The factories encode today's rules and change none of them.
 */

/** Where a request came from. Attribution and telemetry, never authorization. */
export type ExecutionSource =
  | "dashboard"
  | "public_api"
  | "mcp"
  | "cli"
  | "chatgpt"
  | "extension"
  | "sdk"
  | "system";

/** A person, or a workspace-level integration acting on its own. */
export type ExecutionActor =
  | { kind: "user"; userId: string }
  | { kind: "integration"; integrationId: string; ownerUserId: string };

/**
 * `owner`: the only person in a personal workspace. `admin` / `member`: the
 * person's role in the organization, from Ringee's membership table or the
 * Clerk session (the dashboard's source today).
 */
export type WorkspaceAuthority = "owner" | "admin" | "member";

export type CredentialMethod =
  | "clerk"
  | "integration_key"
  | "personal_key"
  | "oauth";

export interface ExecutionContext extends OwnershipContext {
  organizationId: string | null;
  actor: ExecutionActor;
  /**
   * Resolved once per request where the credential already knows it. Absent
   * for integration keys: a service that needs admin authority resolves it
   * live from the integration's creator, as it does today.
   */
  authority?: WorkspaceAuthority;
  /** Set when an organization member's reads are narrowed to their own rows. */
  memberScopeUserId?: string;
  source: ExecutionSource;
  credential: { method: CredentialMethod; id?: string };
  /**
   * The identity provider's ids of the organizations an OAuth token was
   * granted on its consent screen (MCP-010). Absent: the credential is not
   * limited to particular organizations. Workspace tools list and switch to
   * these only.
   */
  organizationGrants?: readonly string[];
  requestId?: string;
}

/** The MCP client name the `ringee` CLI announces (MCP-008). */
export const RINGEE_CLI_CLIENT_NAME = "ringee-cli";

/**
 * The authority a membership role grants. Both role spellings Ringee stores
 * (`org:admin` from Clerk, plain `admin`) are admins; any other role inside
 * an organization — including none — is a member, the least authority.
 */
export function authorityOf(
  organizationId: string | null | undefined,
  role: string | null | undefined,
): WorkspaceAuthority {
  if (!organizationId) return "owner";
  return role === "org:admin" || role === "admin" ? "admin" : "member";
}

function personScope(input: {
  userId: string;
  organizationId: string | null;
  role: string | null;
}): { memberScopeUserId?: string } {
  // Call history has always required the canonical Clerk administrator role.
  const memberScopeUserId = resolveMemberFilter({
    id: input.userId,
    activeOrgId: input.organizationId,
    activeOrgRole: input.role,
  });
  return memberScopeUserId ? { memberScopeUserId } : {};
}

/**
 * A Custom Integration key on the Public API. The workspace comes only from
 * the stored integration (HOOK-007); it is a workspace-level principal, so
 * nothing is narrowed to a member, and authority stays unresolved here.
 */
export function fromIntegrationKey(input: {
  integrationId: string;
  userId: string;
  organizationId: string | null;
}): ExecutionContext {
  return {
    userId: input.userId,
    organizationId: input.organizationId ?? null,
    actor: {
      kind: "integration",
      integrationId: input.integrationId,
      ownerUserId: input.userId,
    },
    source: "public_api",
    credential: { method: "integration_key", id: input.integrationId },
  };
}

/**
 * A personal API key (MCP, connector URLs, the CLI). The workspace is the
 * user's active one, re-resolved on every request (MCP-006); `role` is their
 * membership role there. The CLI is told apart by the client name it
 * announces, which the client asserts: attribution only.
 */
export function fromPersonalKey(input: {
  userId: string;
  organizationId: string | null;
  role: string | null;
  apiKeyId: string;
  clientName?: string | null;
}): ExecutionContext {
  const authority = authorityOf(input.organizationId, input.role);
  return {
    userId: input.userId,
    organizationId: input.organizationId ?? null,
    actor: { kind: "user", userId: input.userId },
    authority,
    ...personScope(input),
    source: input.clientName === RINGEE_CLI_CLIENT_NAME ? "cli" : "mcp",
    credential: { method: "personal_key", id: input.apiKeyId },
  };
}

/**
 * An OAuth access token on an MCP endpoint (MCP-010), from any client: the
 * same workspace rule and authority as a personal key. `source` says which
 * surface it came through (`chatgpt` for the ChatGPT app's endpoint, `mcp`
 * otherwise) and `clientId` which OAuth client the person connected — both
 * attribution only.
 */
export function fromOAuthUser(input: {
  userId: string;
  organizationId: string | null;
  role: string | null;
  clientId?: string | null;
  source?: ExecutionSource;
  organizationGrants?: readonly string[] | null;
}): ExecutionContext {
  const authority = authorityOf(input.organizationId, input.role);
  return {
    userId: input.userId,
    organizationId: input.organizationId ?? null,
    actor: { kind: "user", userId: input.userId },
    authority,
    ...personScope(input),
    source: input.source ?? "mcp",
    credential: input.clientId
      ? { method: "oauth", id: input.clientId }
      : { method: "oauth" },
    ...(input.organizationGrants
      ? { organizationGrants: [...input.organizationGrants] }
      : {}),
  };
}

/**
 * A dashboard request behind `ClerkAuthGuard`: the same workspace as
 * `createOwnershipContext(user)` and the same narrowing as
 * `resolveMemberFilter(user)`.
 */
export function fromClerkUser(
  user: CurrentUserData,
  source: ExecutionSource = "dashboard",
): ExecutionContext {
  const organizationId = user.activeOrgId ?? null;
  const memberScopeUserId = resolveMemberFilter(user);
  return {
    userId: user.id,
    organizationId,
    actor: { kind: "user", userId: user.id },
    authority: authorityOf(organizationId, user.activeOrgRole),
    ...(memberScopeUserId ? { memberScopeUserId } : {}),
    source,
    credential: { method: "clerk" },
  };
}

/**
 * The plain ownership context existing services take. A copy, so nothing a
 * service spreads into a query or persists carries the extra fields.
 */
export function toOwnershipContext(ctx: OwnershipContext): OwnershipContext {
  return { userId: ctx.userId, organizationId: ctx.organizationId ?? null };
}
