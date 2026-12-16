/**
 * OAuth 2.1 access tokens presented to Ringee's resource servers — the MCP
 * endpoint — and the resource indicators (RFC 8707) that bind them to one
 * server (MCP-010).
 *
 * Provider-neutral: the identity provider's adapter (`clerk/`) fills
 * `VerifiedOAuthAccessToken`; nothing outside the adapter sees a provider
 * object. Ringee does not run an authorization server of its own.
 */

/** What the authorization server vouched for, in Ringee's terms. */
export interface VerifiedOAuthAccessToken {
  /** The identity provider's id for the person who granted access. */
  subject: string;
  /** The OAuth client the person granted access to (ChatGPT, Claude, …). */
  clientId: string | null;
  scopes: string[];
  /** Every resource the token was issued for (RFC 8707); empty when none. */
  audiences: string[];
  /**
   * The identity provider's ids of the organizations the person granted the
   * client on the consent screen. Null when the token names none: the client
   * asked for no organization access, so the token acts as the user alone.
   */
  organizations: string[] | null;
  expiresAt: Date | null;
  /** The token's own id (`jti`): attribution, never a credential. */
  tokenId: string | null;
  format: "jwt" | "opaque";
}

export type OAuthAccessTokenRejection =
  /** Not a token this provider issues, or not decodable. */
  | "malformed"
  /** Signature, issuer, type or claims do not check out. */
  | "invalid"
  | "expired"
  | "revoked"
  /** No authorization server is configured for this deployment. */
  | "unsupported";

/** The token was refused. The caller answers 401 with an `invalid_token` challenge. */
export class OAuthAccessTokenError extends Error {
  constructor(
    readonly reason: OAuthAccessTokenRejection,
    message: string,
  ) {
    super(message);
    this.name = "OAuthAccessTokenError";
  }
}

/**
 * The authorization server could not be asked (network, outage, rate limit).
 * Not the token's fault: the caller answers 503 so the client keeps its token.
 */
export class OAuthProviderUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthProviderUnavailableError";
  }
}

/**
 * Verifies an access token issued by the authorization server Ringee's
 * resource servers trust. Throws `OAuthAccessTokenError` for a token that must
 * be refused and `OAuthProviderUnavailableError` when it cannot tell.
 *
 * Audience is NOT checked here: which resource a token must name depends on
 * the endpoint it reached (`McpAccessService`).
 */
export abstract class OAuthAccessTokenVerifier {
  /**
   * The authorization server's issuer identifier, exactly as published in
   * protected-resource metadata. Null when OAuth is not configured, in which
   * case `verify` refuses every token with `unsupported`.
   */
  abstract readonly issuer: string | null;

  abstract verify(token: string): Promise<VerifiedOAuthAccessToken>;
}

// ── Resource indicators (RFC 8707, RFC 9728) ─────────────────────────────

/**
 * A resource identifier in the form two parties must agree on: lower-case
 * scheme and host, no default port, no trailing slash, no query or fragment.
 * Null when `value` is not an absolute http(s) URL.
 */
export function canonicalResource(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.search || url.hash || url.username || url.password) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** Whether `audiences` names `resource`, compared in canonical form. */
export function audienceIncludes(
  audiences: readonly string[],
  resource: string,
): boolean {
  const wanted = canonicalResource(resource);
  if (!wanted) return false;
  return audiences.some((audience) => canonicalResource(audience) === wanted);
}

/**
 * Where a resource's protected-resource metadata lives (RFC 9728 §3.1): the
 * well-known suffix inserted between the host and the resource's path, so
 * `https://api.example.com/api/mcp` is described at
 * `https://api.example.com/.well-known/oauth-protected-resource/api/mcp`.
 */
export function protectedResourceMetadataUrl(resource: string): string {
  const canonical = canonicalResource(resource);
  if (!canonical) {
    throw new Error(`Not an absolute http(s) resource URL: ${resource}`);
  }
  const url = new URL(canonical);
  const path = url.pathname === "/" ? "" : url.pathname;
  return `${url.origin}/.well-known/oauth-protected-resource${path}`;
}
