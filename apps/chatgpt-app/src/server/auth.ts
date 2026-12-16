import type { IncomingMessage } from "node:http";

/**
 * OAuth 2.1 surface for the ChatGPT App MCP server (RFC 9728 + MCP auth).
 *
 * This server is a protected resource of its own — `<RINGEE_PUBLIC_URL>/mcp` —
 * whose authorization server is Ringee's (Clerk). It holds no verification
 * logic: every request first opens the backend's OAuth MCP route with the
 * caller's token, and the backend's shared verifier (MCP-010) answers 401 or
 * 403 for a token it refuses, which `serve.ts` returns to ChatGPT as is. So a
 * request never succeeds on a token nobody checked, and an expired token
 * makes ChatGPT refresh it.
 *
 * Auth is OPT-IN so local development works without it. Production sets
 * RINGEE_REQUIRE_AUTH=true, RINGEE_PUBLIC_URL and RINGEE_OAUTH_ISSUER.
 */

export interface AuthConfig {
  enabled: boolean;
  /** Canonical URL of THIS MCP endpoint (the OAuth "resource", RFC 8707). */
  resource: string;
  /** Authorization server issuer URL(s). */
  authorizationServers: string[];
  scopes: string[];
}

/**
 * Refresh tokens are the authorization server's business: MCP servers do not
 * advertise `offline_access` (MCP 2026-07-28). Clerk grants it regardless.
 */
const NEVER_ADVERTISED = new Set(["offline_access"]);

export function getAuthConfig(
  env: Record<string, string | undefined> = process.env,
): AuthConfig {
  const enabled = env.RINGEE_REQUIRE_AUTH === "true";
  const origin = (env.RINGEE_PUBLIC_URL || "http://localhost:4250").replace(
    /\/+$/,
    "",
  );
  const issuer = env.RINGEE_OAUTH_ISSUER;
  return {
    enabled,
    // The URL ChatGPT connects to, so the resource it asks tokens for is
    // exactly the server it talks to (RFC 9728 §3.3).
    resource: `${origin}/mcp`,
    authorizationServers: issuer ? [issuer.replace(/\/+$/, "")] : [],
    scopes: (env.RINGEE_OAUTH_SCOPES || "openid profile email")
      .split(/[ ,]+/)
      .filter((scope) => scope && !NEVER_ADVERTISED.has(scope)),
  };
}

/**
 * RFC 9728 §3.1: the well-known suffix goes between the host and the
 * resource's path — `https://host/.well-known/oauth-protected-resource/mcp`.
 */
export function resourceMetadataUrl(cfg: AuthConfig): string {
  const url = new URL(cfg.resource);
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "");
  return `${url.origin}/.well-known/oauth-protected-resource${path}`;
}

/** RFC 9728 protected-resource metadata document. */
export function buildProtectedResourceMetadata(cfg: AuthConfig) {
  return {
    resource: cfg.resource,
    authorization_servers: cfg.authorizationServers,
    scopes_supported: cfg.scopes,
    bearer_methods_supported: ["header"],
    resource_name: "Ringee",
  };
}

/**
 * The 401 challenge (RFC 6750 §3, MCP authorization). `error` is set when a
 * token was presented and refused, which tells the client to refresh or
 * re-authorize rather than to start discovery from scratch.
 */
export function wwwAuthenticate(
  cfg: AuthConfig,
  refused?: { description: string },
): string {
  const params = [
    `resource_metadata="${resourceMetadataUrl(cfg)}"`,
    `scope="${cfg.scopes.join(" ")}"`,
  ];
  if (refused) {
    params.push(
      'error="invalid_token"',
      `error_description="${refused.description.replace(/["\\]/g, "")}"`,
    );
  }
  return `Bearer ${params.join(", ")}`;
}

export function extractBearer(req: IncomingMessage): string | null {
  const header = req.headers["authorization"];
  if (!header || Array.isArray(header)) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return m ? m[1]! : null;
}
