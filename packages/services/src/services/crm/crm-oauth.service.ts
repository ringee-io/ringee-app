import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { apiConfiguration } from "@ringee/configuration";
import {
  CrmProviderType,
  OrganizationRepository,
  UserRepository,
} from "@ringee/database";
import {
  CrmProviderRegistry,
  CryptoService,
  OwnershipContext,
  RedisService,
  trustedFrontendOrigin,
} from "@ringee/platform";
import { CrmConnectionService } from "./crm-connection.service";

export type OAuthStartOptions = {
  provider: CrmProviderType;
  scope?: "personal" | "organization";
  redirectFrontendUrl?: string;
  providerMetadata?: Record<string, unknown>;
};

export type OAuthStatePayload = {
  userId: string;
  organizationId: string | null;
  scope: "personal" | "organization";
  provider: CrmProviderType;
  nonce: string;
  redirectFrontendUrl?: string;
  providerMetadata?: Record<string, unknown>;
  codeVerifier?: string;
};

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

@Injectable()
export class CrmOAuthService {
  private readonly logger = new Logger(CrmOAuthService.name);

  constructor(
    private readonly registry: CrmProviderRegistry,
    private readonly crypto: CryptoService,
    private readonly redis: RedisService,
    private readonly connections: CrmConnectionService,
    private readonly organizations: OrganizationRepository,
    private readonly users: UserRepository,
  ) {}

  getBackendRedirectUri(provider: CrmProviderType): string {
    const base = apiConfiguration.BACKEND_URL as string | undefined;
    if (!base) throw new BadRequestException("BACKEND_URL not configured");
    return `${base.replace(/\/$/, "")}/api/crm/${provider}/oauth/callback`;
  }

  /**
   * The provider's authorization URL, and the value the starting browser must
   * hold (as a cookie) for the callback to be accepted: a state is bound to
   * the browser that started it, so a link started by someone else cannot
   * attach whoever approves it to their workspace.
   */
  async createAuthorizationUrl(
    ctx: OwnershipContext,
    opts: OAuthStartOptions,
  ): Promise<{ url: string; browserBinding: string }> {
    const provider = this.registry.get(opts.provider);
    if (
      opts.scope !== undefined &&
      opts.scope !== "personal" &&
      opts.scope !== "organization"
    ) {
      throw new BadRequestException("invalid CRM workspace scope");
    }
    const scope: "personal" | "organization" =
      opts.scope ?? (ctx.organizationId ? "organization" : "personal");

    if (scope === "organization" && !ctx.organizationId) {
      throw new BadRequestException(
        "cannot start organization-scoped oauth without an active organization",
      );
    }

    const nonce = this.randomHex(16);
    const codeVerifier = provider.requiresPkce
      ? randomBytes(32).toString("base64url")
      : undefined;
    const state = this.crypto.encrypt({
      v: 1,
      userId: ctx.userId,
      organizationId: scope === "organization" ? ctx.organizationId : null,
      scope,
      provider: opts.provider,
      nonce,
      codeVerifier,
      providerMetadata: opts.providerMetadata,
      // Only back to one of Ringee's own frontends; anything else would make
      // the callback an open redirect.
      redirectFrontendUrl: safeReturnUrl(opts.redirectFrontendUrl),
    });

    const url = provider.getAuthorizationUrl({
      redirectUri: this.getBackendRedirectUri(opts.provider),
      state,
      providerMetadata: opts.providerMetadata,
      codeChallenge: codeVerifier
        ? createHash("sha256").update(codeVerifier).digest("base64url")
        : undefined,
    });
    await this.redis.set(this.nonceKey(nonce), "1", STATE_TTL_MS);
    return { url, browserBinding: nonce };
  }

  async consumeState(
    stateRaw: string,
    browserBinding: string | null,
  ): Promise<OAuthStatePayload> {
    if (typeof stateRaw !== "string" || stateRaw.length > 5000)
      throw new UnauthorizedException("invalid oauth state");
    let decoded: Record<string, unknown>;
    try {
      decoded = this.crypto.decrypt(stateRaw);
    } catch {
      throw new UnauthorizedException("invalid oauth state");
    }
    const payload = decoded as Partial<OAuthStatePayload>;
    if (
      !payload.userId ||
      !payload.scope ||
      !payload.provider ||
      !payload.nonce
    ) {
      throw new UnauthorizedException("invalid oauth state");
    }
    if (!sameSecret(payload.nonce, browserBinding)) {
      throw new UnauthorizedException(
        "oauth state was not started in this browser",
      );
    }
    if (
      !(await this.redis.compareAndSwap(
        this.nonceKey(payload.nonce),
        "1",
        null,
      ))
    ) {
      throw new UnauthorizedException("oauth state expired or already used");
    }
    return {
      userId: payload.userId,
      organizationId: payload.organizationId ?? null,
      scope: payload.scope,
      provider: payload.provider,
      nonce: payload.nonce,
      codeVerifier: payload.codeVerifier,
      providerMetadata: payload.providerMetadata,
      redirectFrontendUrl:
        safeReturnUrl(payload.redirectFrontendUrl) ?? undefined,
    };
  }

  async handleCallback(
    provider: CrmProviderType,
    code: string,
    stateRaw: string,
    browserBinding: string | null,
    providerMetadata?: Record<string, unknown>,
  ): Promise<{
    connectionId: string;
    accountName: string | null;
    redirectFrontendUrl?: string;
  }> {
    const state = await this.consumeState(stateRaw, browserBinding);
    if (state.provider !== provider) {
      throw new UnauthorizedException("oauth provider mismatch");
    }
    const ctx: OwnershipContext = {
      userId: state.userId,
      organizationId:
        state.scope === "organization" ? state.organizationId : null,
    };
    const providerImpl = this.registry.get(provider);
    const redirectUri = this.getBackendRedirectUri(provider);

    await this.assertWorkspaceAdmin(ctx);

    const tokens = await providerImpl.exchangeCode({
      code,
      redirectUri,
      codeVerifier: state.codeVerifier,
      providerMetadata: { ...providerMetadata, ...state.providerMetadata },
    });

    const workspace = await providerImpl.getWorkspaceInfo({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? null,
      accountId: "",
      connectionId: "",
      providerMetadata: tokens.providerMetadata,
    });

    await this.assertWorkspaceAdmin(ctx);
    const connection = await this.connections.upsertFromOAuth(ctx, provider, {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? null,
      expiresAt: tokens.expiresAt ?? null,
      scopes: tokens.scopes,
      externalAccountId: workspace.accountId,
      externalAccountName: workspace.accountName,
      providerMetadata: workspace.metadata ?? tokens.providerMetadata ?? null,
      capabilities: (workspace.capabilities ?? null) as Record<
        string,
        unknown
      > | null,
    });

    return {
      connectionId: connection.id,
      accountName: workspace.accountName,
      redirectFrontendUrl: state.redirectFrontendUrl,
    };
  }

  private async assertWorkspaceAdmin(ctx: OwnershipContext): Promise<void> {
    const user = await this.users.findById(ctx.userId);
    if (
      !user ||
      user.blockedAt ||
      !(await this.organizations.isWorkspaceAdmin(ctx))
    ) {
      throw new UnauthorizedException(
        "CRM connection requires workspace admin access",
      );
    }
  }

  private nonceKey(nonce: string): string {
    return `crm:oauth:nonce:${nonce}`;
  }

  private randomHex(bytes: number): string {
    return randomBytes(bytes).toString("hex");
  }
}

/** A return URL on one of Ringee's own frontends, else `null`. */
function safeReturnUrl(value: unknown): string | null {
  if (typeof value !== "string" || !trustedFrontendOrigin(value)) return null;
  return value;
}

function sameSecret(expected: string, actual: string | null): boolean {
  if (!actual) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}
