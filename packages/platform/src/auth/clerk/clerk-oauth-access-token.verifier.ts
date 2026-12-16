import { createHash } from "node:crypto";
import {
  createRemoteJWKSet,
  errors as joseErrors,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";
import {
  OAuthAccessTokenError,
  OAuthAccessTokenVerifier,
  OAuthProviderUnavailableError,
  type VerifiedOAuthAccessToken,
} from "../oauth-access-token";

/**
 * Clerk as the OAuth 2.1 authorization server for Ringee's MCP endpoint
 * (MCP-010). Clerk issues two access-token formats, chosen per OAuth
 * application:
 *
 * - **JWT** (RFC 9068, `typ: at+jwt`) — the default for applications created
 *   since 2026-01-08, which includes every client that registers itself
 *   (DCR/CIMD). Verified here against the instance's published keys.
 * - **Opaque** (`oat_…`) — older applications. Verified by Clerk's Backend
 *   API, read raw because SDK 2.x drops the `aud` field.
 *
 * The SDK the API ships (`@clerk/express` 1.x) only knows the opaque format and
 * refuses the JWT as a malformed session token, hence this verifier. Session
 * tokens (`typ: JWT`) are refused: a dashboard session is not an MCP credential.
 */

const OPAQUE_TOKEN_PREFIX = "oat_";
/** Three base64url segments: a JWS in compact serialization. */
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
/** Larger than any token Clerk issues; bounds the work an attacker can size. */
const MAX_TOKEN_LENGTH = 8_192;
const CLOCK_TOLERANCE_SECONDS = 5;
const CLERK_API_URL = "https://api.clerk.com/v1";
const PROVIDER_TIMEOUT_MS = 5_000;
/**
 * How long an opaque token's verdict is reused. Keeps the Backend API off the
 * hot path of a busy client; a revocation reaches it within this window.
 */
const OPAQUE_VERDICT_TTL_MS = 30_000;
const OPAQUE_VERDICT_MAX_ENTRIES = 1_000;

export interface ClerkOAuthVerifierOptions {
  /** The instance's Frontend API URL — the issuer of its OAuth tokens. */
  issuer: string | null;
  /** Backend API secret, for opaque tokens. Without it they are refused. */
  secretKey: string | null;
  /** Test seams. */
  jwks?: JWTVerifyGetKey;
  fetch?: typeof fetch;
  now?: () => number;
}

type OpaqueVerdict =
  | { until: number; token: VerifiedOAuthAccessToken }
  | { until: number; error: OAuthAccessTokenError };

/**
 * The Frontend API URL a publishable key names (`pk_live_<base64("host$")>`),
 * which is the issuer of the instance's OAuth tokens. Null when the key is
 * not a Clerk publishable key.
 */
export function clerkIssuerFromPublishableKey(
  publishableKey: string | null | undefined,
): string | null {
  const match = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(
    publishableKey?.trim() ?? "",
  );
  if (!match) return null;
  const decoded = Buffer.from(match[1]!, "base64").toString("utf8");
  if (!decoded.endsWith("$")) return null;
  const host = decoded.slice(0, -1).toLowerCase();
  if (
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
      host,
    )
  ) {
    return null;
  }
  return `https://${host}`;
}

export class ClerkOAuthAccessTokenVerifier extends OAuthAccessTokenVerifier {
  readonly issuer: string | null;
  private readonly secretKey: string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private jwksGetter: JWTVerifyGetKey | undefined;
  private readonly opaqueVerdicts = new Map<string, OpaqueVerdict>();

  constructor(options: ClerkOAuthVerifierOptions) {
    super();
    this.issuer = options.issuer
      ? withoutTrailingSlashes(options.issuer)
      : null;
    this.secretKey = options.secretKey || null;
    this.jwksGetter = options.jwks;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  async verify(token: string): Promise<VerifiedOAuthAccessToken> {
    if (!this.issuer) {
      throw new OAuthAccessTokenError(
        "unsupported",
        "OAuth is not configured on this server.",
      );
    }
    if (!token || token.length > MAX_TOKEN_LENGTH) {
      throw new OAuthAccessTokenError("malformed", "Malformed access token.");
    }
    if (token.startsWith(OPAQUE_TOKEN_PREFIX)) {
      return this.verifyOpaque(token);
    }
    if (JWT_SHAPE.test(token)) {
      return this.verifyJwt(token, this.issuer);
    }
    throw new OAuthAccessTokenError("malformed", "Malformed access token.");
  }

  // ── JWT access tokens (RFC 9068) ──────────────────────────────────────

  private jwks(issuer: string): JWTVerifyGetKey {
    // jose caches the key set and refetches on an unknown `kid`, at most
    // once per cooldown, so a forged `kid` cannot make us hammer Clerk.
    this.jwksGetter ??= createRemoteJWKSet(
      new URL(`${issuer}/.well-known/jwks.json`),
      { timeoutDuration: PROVIDER_TIMEOUT_MS },
    );
    return this.jwksGetter;
  }

  private async verifyJwt(
    token: string,
    issuer: string,
  ): Promise<VerifiedOAuthAccessToken> {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.jwks(issuer), {
        issuer,
        // An access token, never a session or ID token (RFC 9068 §2.1).
        typ: "at+jwt",
        algorithms: ["RS256"],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ["sub", "exp"],
        currentDate: new Date(this.now()),
      }));
    } catch (error) {
      throw jwtFailure(error);
    }
    const subject = stringClaim(payload.sub);
    if (!subject) {
      throw new OAuthAccessTokenError("invalid", "Invalid access token.");
    }
    // `jwtVerify` judged expiry at the time it started; the key fetch may
    // have taken a while since. Judge it again now, with the same tolerance.
    return assertUnexpired(
      {
        subject,
        clientId: stringClaim(payload.client_id) ?? stringClaim(payload.azp),
        scopes: scopesOf(payload.scp ?? payload.scope),
        audiences: audiencesOf(payload.aud),
        organizations: organizationsOf(payload.org_id, payload.granted_orgs),
        expiresAt:
          typeof payload.exp === "number" ? new Date(payload.exp * 1000) : null,
        tokenId: stringClaim(payload.jti),
        format: "jwt",
      },
      this.now(),
    );
  }

  // ── Opaque access tokens (Backend API) ────────────────────────────────

  private async verifyOpaque(token: string): Promise<VerifiedOAuthAccessToken> {
    if (!this.secretKey) {
      throw new OAuthAccessTokenError(
        "unsupported",
        "Opaque access tokens cannot be verified on this server.",
      );
    }
    // Keyed by a digest: the token itself is never kept.
    const key = createHash("sha256").update(token).digest("hex");
    const now = this.now();
    const cached = this.opaqueVerdicts.get(key);
    if (cached && cached.until > now) {
      if ("error" in cached) throw cached.error;
      return assertUnexpired(cached.token, now);
    }

    let verdict: OpaqueVerdict;
    try {
      verdict = {
        until: now + OPAQUE_VERDICT_TTL_MS,
        token: await this.introspect(token),
      };
    } catch (error) {
      if (!(error instanceof OAuthAccessTokenError)) throw error;
      verdict = { until: now + OPAQUE_VERDICT_TTL_MS, error };
    }
    this.remember(key, verdict);
    if ("error" in verdict) throw verdict.error;
    return verdict.token;
  }

  private async introspect(token: string): Promise<VerifiedOAuthAccessToken> {
    let response: Response;
    try {
      response = await this.fetchImpl(
        `${CLERK_API_URL}/oauth_applications/access_tokens/verify`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.secretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ access_token: token }),
          signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
        },
      );
    } catch {
      throw new OAuthProviderUnavailableError(
        "Clerk could not be reached to verify the access token.",
      );
    }

    // 404 is Clerk's answer for a token it does not know. 401 means OUR
    // secret was refused and 429/5xx that Clerk could not answer: none of
    // those is the token's fault, so the client keeps it.
    if (response.status === 404 || response.status === 400) {
      throw new OAuthAccessTokenError("invalid", "Invalid access token.");
    }
    if (!response.ok) {
      throw new OAuthProviderUnavailableError(
        `Clerk could not verify the access token (HTTP ${response.status}).`,
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await response.json()) as Record<string, unknown>;
    } catch {
      throw new OAuthProviderUnavailableError(
        "Clerk answered the token verification with an unreadable body.",
      );
    }

    if (body.revoked === true) {
      throw new OAuthAccessTokenError(
        "revoked",
        "The access token was revoked.",
      );
    }
    const subject = stringClaim(body.subject);
    if (!subject) {
      throw new OAuthAccessTokenError("invalid", "Invalid access token.");
    }
    const expiresAt = timestampOf(body.expiration);
    const verified: VerifiedOAuthAccessToken = {
      subject,
      clientId: stringClaim(body.client_id),
      scopes: scopesOf(body.scopes),
      audiences: audiencesOf(body.aud),
      organizations: organizationsOf(body.org_id, body.granted_orgs),
      expiresAt,
      tokenId: stringClaim(body.id),
      format: "opaque",
    };
    if (body.expired === true) {
      throw new OAuthAccessTokenError("expired", "The access token expired.");
    }
    // Judged when Clerk answered, not when the request started.
    return assertUnexpired(verified, this.now());
  }

  private remember(key: string, verdict: OpaqueVerdict): void {
    if (this.opaqueVerdicts.size >= OPAQUE_VERDICT_MAX_ENTRIES) {
      // Oldest first: a Map iterates in insertion order.
      const oldest = this.opaqueVerdicts.keys().next().value;
      if (oldest !== undefined) this.opaqueVerdicts.delete(oldest);
    }
    this.opaqueVerdicts.set(key, verdict);
  }
}

/**
 * `value` without its trailing `/`s. A loop rather than `/\/+$/`: that regex
 * restarts at every `/` of a run that does not end the string, which is
 * quadratic on a long run of them (CodeQL `js/polynomial-redos`).
 */
function withoutTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end--;
  return value.slice(0, end);
}

function jwtFailure(error: unknown): Error {
  if (error instanceof joseErrors.JWTExpired) {
    return new OAuthAccessTokenError("expired", "The access token expired.");
  }
  if (
    // A key set that cannot be fetched (timeout, network, non-200, bad JSON:
    // jose's generic error) or parsed is Clerk's outage, not a bad token. A
    // token whose `kid` is not in a fetched set is bad.
    error instanceof joseErrors.JWKSTimeout ||
    error instanceof joseErrors.JWKSInvalid ||
    (error instanceof joseErrors.JOSEError &&
      error.code === joseErrors.JOSEError.code) ||
    (error instanceof Error && !(error instanceof joseErrors.JOSEError))
  ) {
    return new OAuthProviderUnavailableError(
      "Clerk's signing keys could not be fetched.",
    );
  }
  if (
    error instanceof joseErrors.JWSInvalid ||
    error instanceof joseErrors.JWTInvalid
  ) {
    return new OAuthAccessTokenError("malformed", "Malformed access token.");
  }
  return new OAuthAccessTokenError("invalid", "Invalid access token.");
}

function assertUnexpired(
  token: VerifiedOAuthAccessToken,
  now: number,
): VerifiedOAuthAccessToken {
  if (
    token.expiresAt &&
    token.expiresAt.getTime() + CLOCK_TOLERANCE_SECONDS * 1000 <= now
  ) {
    throw new OAuthAccessTokenError("expired", "The access token expired.");
  }
  return token;
}

function stringClaim(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function scopesOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((scope): scope is string => typeof scope === "string");
  }
  if (typeof value === "string") return value.split(/\s+/).filter(Boolean);
  return [];
}

function audiencesOf(value: unknown): string[] {
  if (typeof value === "string") return value ? [value] : [];
  if (Array.isArray(value)) {
    return value.filter(
      (audience): audience is string =>
        typeof audience === "string" && !!audience,
    );
  }
  return [];
}

/**
 * The organizations a token grants (Clerk's organization selector, shown when
 * the client asks for `user:org:read`): `granted_orgs` lists them when the
 * person picked two or more, `org_id` names the only one otherwise.
 */
function organizationsOf(
  orgId: unknown,
  grantedOrgs: unknown,
): string[] | null {
  if (Array.isArray(grantedOrgs)) {
    const ids = grantedOrgs
      .map((grant) =>
        grant && typeof grant === "object"
          ? (grant as { id?: unknown }).id
          : grant,
      )
      .filter((id): id is string => typeof id === "string" && !!id);
    if (ids.length) return ids;
  }
  const only = stringClaim(orgId);
  return only ? [only] : null;
}

/** Clerk timestamps are epoch milliseconds; tolerate seconds too. */
function timestampOf(value: unknown): Date | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return new Date(value < 1e12 ? value * 1000 : value);
}
