import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import type { PersonalApiKey, User } from "@ringee/database";
import {
  OAuthAccessTokenError,
  OAuthAccessTokenVerifier,
  OAuthProviderUnavailableError,
  type OwnershipContext,
  audienceIncludes,
  hasPersonalApiKeyPrefix,
} from "@ringee/platform";
import { OrganizationService } from "../organization.service";
import { UserService } from "../user.service";
import {
  PersonalApiKeyService,
  assertAccountUsable,
} from "./personal-api-key.service";

/**
 * Which resources a token may be bound to (RFC 8707) on the endpoint it
 * reached. Each MCP endpoint accepts only its own tokens (MCP-010).
 */
export type McpTokenAudience =
  /** The token must name this resource; a token without an audience is refused. */
  | { mustInclude: string }
  /**
   * The ChatGPT app's endpoint, during its migration: the token must name one
   * of the app's own resources, or none at all — Clerk issues a token without
   * an audience while Include Audience is off or when the client sends no
   * `resource`. A token for any other resource, the canonical endpoint
   * included, is refused, so neither endpoint accepts the other's tokens.
   */
  | { oneOf: readonly string[]; orUnbound: true };

/** A credential exactly as the request carried it. */
export interface McpCredential {
  value: string;
  /** `x-ringee-api-key` only ever carries a personal API key. */
  header: "authorization" | "x-ringee-api-key";
}

interface McpCallerBase {
  user: User;
  /** The user's active MCP workspace, membership re-checked (MCP-006). */
  ctx: OwnershipContext;
  /** Their role in `ctx`'s organization; null in the personal workspace. */
  role: string | null;
}

export interface McpApiKeyCaller extends McpCallerBase {
  method: "api_key";
  apiKey: PersonalApiKey;
}

export interface McpOAuthCaller extends McpCallerBase {
  method: "oauth";
  oauth: {
    /** The OAuth client the person connected (ChatGPT, Claude, …). */
    clientId: string | null;
    tokenId: string | null;
    scopes: string[];
    /**
     * The identity provider's ids of the organizations the token was granted,
     * or null when it names none. The workspace tools honor them too.
     */
    organizations: string[] | null;
  };
}

/** Who is calling an MCP endpoint, however they authenticated. */
export type ResolvedMcpCaller = McpApiKeyCaller | McpOAuthCaller;

const OAUTH_PHONE_REQUIRED =
  "Verify your phone number in the Ringee dashboard before connecting an AI assistant.";
const OAUTH_ORGANIZATION_NOT_GRANTED =
  "This connection was not granted access to the active organization. Switch to a workspace it can use, or reconnect it and grant that organization.";

/**
 * The one authentication layer of the MCP endpoints (MCP-010). Two mechanisms
 * — personal API keys (MCP-006) and OAuth 2.1 access tokens issued by the
 * authorization server Ringee trusts (Clerk) — resolve into the same caller:
 * the account that owns the credential (AUTH-003), the same usability checks
 * (blocked, phone verification) and the same active workspace, re-read on
 * every request. Tools then enforce workspace, member, billing and telephony
 * rules exactly as for any other caller.
 */
@Injectable()
export class McpAccessService {
  constructor(
    private readonly apiKeys: PersonalApiKeyService,
    private readonly oauthTokens: OAuthAccessTokenVerifier,
    private readonly users: UserService,
    private readonly organizations: OrganizationService,
  ) {}

  /** The authorization server MCP clients sign in with; null when OAuth is off. */
  get oauthIssuer(): string | null {
    return this.oauthTokens.issuer;
  }

  /**
   * One credential, one mechanism. `X-Ringee-Api-Key`, or a bearer with the
   * personal-key prefix, is checked as a key and nothing else; any other
   * bearer is an OAuth access token. A credential that fails is refused —
   * it never falls through to the other mechanism.
   */
  authenticate(
    credential: McpCredential,
    audience: McpTokenAudience,
  ): Promise<ResolvedMcpCaller> {
    if (
      credential.header === "x-ringee-api-key" ||
      hasPersonalApiKeyPrefix(credential.value)
    ) {
      return this.authenticateApiKey(credential.value);
    }
    return this.authenticateOAuthToken(credential.value, audience);
  }

  async authenticateApiKey(key: string): Promise<McpApiKeyCaller> {
    const resolved = await this.apiKeys.authenticate(key);
    return {
      method: "api_key",
      user: resolved.user,
      ctx: resolved.ctx,
      role: resolved.role,
      apiKey: resolved.apiKey,
    };
  }

  async authenticateOAuthToken(
    token: string,
    audience: McpTokenAudience,
  ): Promise<McpOAuthCaller> {
    // A personal key is never an OAuth token, even on a route that only
    // takes OAuth: refuse it before it reaches the authorization server.
    if (hasPersonalApiKeyPrefix(token)) {
      throw new UnauthorizedException("Invalid access token.");
    }

    let verified;
    try {
      verified = await this.oauthTokens.verify(token);
    } catch (error) {
      if (error instanceof OAuthAccessTokenError) {
        throw new UnauthorizedException(error.message);
      }
      if (error instanceof OAuthProviderUnavailableError) {
        throw new ServiceUnavailableException(
          "Sign-in could not be verified right now. Try again shortly.",
        );
      }
      throw error;
    }

    if (!audienceAccepted(verified.audiences, audience)) {
      throw new UnauthorizedException(
        "This access token was not issued for this server.",
      );
    }

    // The row that owns the login, read fresh: blocks and phone verification
    // change after a token is issued (AUTH-003, WRK-007).
    const user = await this.users.getByClerkId(verified.subject);
    if (!user) {
      throw new UnauthorizedException(
        "No Ringee account matches this sign-in.",
      );
    }
    assertAccountUsable(user, OAUTH_PHONE_REQUIRED);

    const { organizationId, role } =
      await this.organizations.getActiveWorkspace(user.id);
    // A token that names organizations (the person picked them on the
    // consent screen) reaches only those, on top of current membership.
    if (verified.organizations && organizationId) {
      const organization =
        await this.organizations.getOrganizationById(organizationId);
      if (
        !organization ||
        !verified.organizations.includes(organization.clerkId)
      ) {
        throw new ForbiddenException(OAUTH_ORGANIZATION_NOT_GRANTED);
      }
    }
    return {
      method: "oauth",
      user,
      ctx: { userId: user.id, organizationId },
      role,
      oauth: {
        clientId: verified.clientId,
        tokenId: verified.tokenId,
        scopes: verified.scopes,
        organizations: verified.organizations,
      },
    };
  }
}

function audienceAccepted(
  audiences: readonly string[],
  rule: McpTokenAudience,
): boolean {
  if ("mustInclude" in rule) {
    return audienceIncludes(audiences, rule.mustInclude);
  }
  if (audiences.length === 0) return rule.orUnbound;
  return rule.oneOf.some((resource) => audienceIncludes(audiences, resource));
}
