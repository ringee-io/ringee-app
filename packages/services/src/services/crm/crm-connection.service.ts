import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  CrmConnection,
  CrmConnectionRepository,
  CrmConnectionScope,
  CrmConnectionStatus,
  CrmProviderType,
} from "@ringee/database";
import {
  connectableCrmProviders,
  CrmError,
  CrmProviderRegistry,
  CryptoService,
  OwnershipContext,
  RedisService,
} from "@ringee/platform";
import type {
  CrmCapabilities,
  CrmCredentials,
  CrmListRef,
  CrmOwnerRef,
} from "@ringee/platform";

export type DecryptedCrmCredentials = {
  connection: CrmConnection;
  accessToken: string;
  refreshToken: string | null;
};

export function toCrmCredentials(
  decrypted: DecryptedCrmCredentials,
): CrmCredentials {
  const { connection, accessToken, refreshToken } = decrypted;
  const metadata = connection.providerMetadata;
  return {
    accessToken,
    refreshToken,
    accountId: connection.externalAccountId,
    connectionId: connection.id,
    ...(metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? { providerMetadata: metadata }
      : {}),
  };
}

/** The on/off capabilities a connection can record when it connects. */
export type CrmCapabilityFlag = {
  [K in keyof CrmCapabilities]: CrmCapabilities[K] extends boolean ? K : never;
}[keyof CrmCapabilities];

const REFRESH_SKEW_MS = 60_000;
const REFRESH_LEASE_SECONDS = 45;
const REFRESH_LEASE_COMMAND_MS = 1_000;

@Injectable()
export class CrmConnectionService {
  private readonly logger = new Logger(CrmConnectionService.name);

  constructor(
    private readonly repo: CrmConnectionRepository,
    private readonly crypto: CryptoService,
    private readonly registry: CrmProviderRegistry,
    private readonly redis: RedisService,
  ) {}

  resolveScope(ctx: OwnershipContext): {
    scope: CrmConnectionScope;
    organizationId: string | null;
  } {
    if (ctx.organizationId) {
      return { scope: "organization", organizationId: ctx.organizationId };
    }
    return { scope: "personal", organizationId: null };
  }

  /** The CRMs open to new connections, for the catalog. */
  listConnectable(): CrmProviderType[] {
    return connectableCrmProviders();
  }

  listVisible(ctx: OwnershipContext): Promise<CrmConnection[]> {
    return this.repo.listVisibleTo(ctx);
  }

  findById(id: string): Promise<CrmConnection | null> {
    return this.repo.findById(id);
  }

  listActiveForAccounts(
    provider: CrmProviderType,
    accountIds: string[],
  ): Promise<CrmConnection[]> {
    return this.repo.listActiveForAccounts(provider, accountIds);
  }

  async findActive(
    ctx: OwnershipContext,
    provider: CrmProviderType,
  ): Promise<CrmConnection | null> {
    const { scope, organizationId } = this.resolveScope(ctx);
    return this.repo.findActive({
      provider,
      scope,
      userId: ctx.userId,
      organizationId,
    });
  }

  /**
   * All active connections visible to this ownership context, regardless
   * of provider. Outbound services (call logs, notes, tasks) fan out to
   * every one so users with multiple CRMs connected get synced to all.
   */
  async listActive(ctx: OwnershipContext): Promise<CrmConnection[]> {
    return this.repo.listActiveForContext({
      userId: ctx.userId,
      organizationId: ctx.organizationId ?? null,
    });
  }

  /**
   * Whether a connection may be used for a capability. Only an explicit
   * `false` recorded when it connected rules it out — an optional HubSpot
   * scope the portal declined, an Odoo key without activity rights. A
   * capability the connection never recorded is "not known", never "no".
   */
  allows(connection: CrmConnection, capability: CrmCapabilityFlag): boolean {
    const recorded = connection.capabilities as Partial<
      Record<CrmCapabilityFlag, unknown>
    > | null;
    return recorded?.[capability] !== false;
  }

  /**
   * The CRM's lists for a connection, read with a fresh token. Empty when the
   * provider has none, or when the connection recorded that it may not read
   * them — HubSpot's optional `crm.lists.read` scope, declined at install —
   * rather than asking the provider for a guaranteed 403.
   */
  async listLists(connection: CrmConnection): Promise<CrmListRef[]> {
    if (!this.allows(connection, "supportsLists")) return [];
    const provider = this.registry.get(connection.provider);
    if (!provider.listLists) return [];
    const listLists = provider.listLists.bind(provider);
    return this.runWithFreshCredentials(connection, (creds) =>
      listLists(creds),
    );
  }

  /**
   * The CRM's users for a connection (HubSpot owners, Attio workspace
   * members, Odoo internal users), read with a fresh token. Empty when the
   * provider cannot list them.
   */
  async listMembers(connection: CrmConnection): Promise<CrmOwnerRef[]> {
    const provider = this.registry.get(connection.provider);
    if (!provider.listMembers) return [];
    const listMembers = provider.listMembers.bind(provider);
    return this.runWithFreshCredentials(connection, (creds) =>
      listMembers(creds),
    );
  }

  /**
   * Credential-based upsert for providers that don't use OAuth
   * (e.g. Odoo 14–18 and Odoo 19+). The caller passes an already-encrypted
   * credential blob that the provider can decode later; there is no
   * refresh token because the API key is long-lived.
   */
  async upsertFromCredentials(
    ctx: OwnershipContext,
    provider: CrmProviderType,
    input: {
      credentialBlob: string;
      externalAccountId: string;
      externalAccountName: string | null;
      providerMetadata?: Record<string, unknown> | null;
      capabilities?: Record<string, unknown> | null;
      scopes?: string[];
      preserveAccount?: boolean;
    },
  ): Promise<CrmConnection> {
    const { scope, organizationId } = this.resolveScope(ctx);
    const accessTokenCiphertext = this.crypto.encrypt({
      t: input.credentialBlob,
    });

    const connection = await this.repo.upsertConnection({
      ctx: {
        provider,
        scope,
        userId: ctx.userId,
        organizationId,
      },
      externalAccountId: input.externalAccountId,
      externalAccountName: input.externalAccountName,
      accessTokenCiphertext,
      refreshTokenCiphertext: null,
      tokenExpiresAt: null,
      scopes: input.scopes ?? [],
      providerMetadata: input.providerMetadata ?? undefined,
      capabilities: input.capabilities ?? undefined,
      preserveAccount: input.preserveAccount,
    });
    if (!connection)
      throw new ConflictException(
        "Forget this CRM connection before connecting a different account",
      );
    return connection;
  }

  async connectApiKey(
    ctx: OwnershipContext,
    type: CrmProviderType,
    accountHost: unknown,
    key: unknown,
  ): Promise<{ id: string; accountName: string | null }> {
    const provider = this.registry.tryGet(type);
    if (!provider?.acceptsApiKey)
      throw new BadRequestException(
        "CRM provider does not support an API key connection",
      );
    // An OAuth adapter refuses by itself without its credentials. An API key
    // adapter has none, so a closed one is refused here.
    if (!this.listConnectable().includes(type))
      throw new ServiceUnavailableException(
        "This CRM is not open to new connections yet",
      );
    if (
      typeof accountHost !== "string" ||
      !accountHost.trim() ||
      accountHost.length > 253 ||
      typeof key !== "string" ||
      key.length > 2048 ||
      !/^[\x21-\x7e]+$/.test(key.trim())
    ) {
      throw new BadRequestException(
        "A valid CRM account and API key are required",
      );
    }
    const providerMetadata = { accountHost: accountHost.trim() };
    const accessToken = key.trim();
    let workspace;
    try {
      workspace = await provider.getWorkspaceInfo({
        accessToken,
        accountId: "",
        connectionId: "",
        providerMetadata,
      });
    } catch (error) {
      if (error instanceof CrmError && !error.retryable)
        throw new BadRequestException("CRM account or API key was rejected");
      throw new ServiceUnavailableException(
        "CRM authentication is temporarily unavailable",
      );
    }
    const connection = await this.upsertFromCredentials(ctx, type, {
      credentialBlob: accessToken,
      externalAccountId: workspace.accountId,
      externalAccountName: workspace.accountName,
      providerMetadata: workspace.metadata ?? providerMetadata,
      capabilities: workspace.capabilities ?? null,
      preserveAccount: true,
    });
    return { id: connection.id, accountName: connection.externalAccountName };
  }

  async upsertFromOAuth(
    ctx: OwnershipContext,
    provider: CrmProviderType,
    input: {
      accessToken: string;
      refreshToken: string | null;
      expiresAt: Date | null;
      scopes?: string[];
      externalAccountId: string;
      externalAccountName: string | null;
      providerMetadata?: Record<string, unknown> | null;
      capabilities?: Record<string, unknown> | null;
    },
  ): Promise<CrmConnection> {
    const { scope, organizationId } = this.resolveScope(ctx);
    const accessTokenCiphertext = this.crypto.encrypt({ t: input.accessToken });
    const refreshTokenCiphertext = input.refreshToken
      ? this.crypto.encrypt({ t: input.refreshToken })
      : null;

    const connection = await this.repo.upsertConnection({
      ctx: {
        provider,
        scope,
        userId: ctx.userId,
        organizationId,
      },
      externalAccountId: input.externalAccountId,
      externalAccountName: input.externalAccountName,
      accessTokenCiphertext,
      refreshTokenCiphertext,
      tokenExpiresAt: input.expiresAt,
      scopes: input.scopes ?? [],
      providerMetadata: input.providerMetadata ?? undefined,
      capabilities: input.capabilities ?? undefined,
      preserveAccount: provider !== "attio" && provider !== "hubspot",
      preserveMetadataFields:
        provider === "monday"
          ? ["contactBoardId", "companyBoardId", "taskBoardId"]
          : undefined,
    });
    if (!connection) {
      throw new ConflictException(
        "Forget this CRM connection before changing its account or boards",
      );
    }
    return connection;
  }

  private async updateTokens(
    connection: CrmConnection,
    tokens: {
      accessToken: string;
      refreshToken?: string | null;
      expiresAt?: Date | null;
      providerMetadata?: Record<string, unknown>;
    },
  ): Promise<CrmConnection | null> {
    const accessTokenCiphertext = this.crypto.encrypt({
      t: tokens.accessToken,
    });
    const refreshTokenCiphertext = tokens.refreshToken
      ? this.crypto.encrypt({ t: tokens.refreshToken })
      : undefined;
    return this.repo.updateTokens(
      connection.id,
      connection.accessTokenCiphertext,
      {
        accessTokenCiphertext,
        refreshTokenCiphertext,
        tokenExpiresAt: tokens.expiresAt ?? null,
        providerMetadata: tokens.providerMetadata,
      },
    );
  }

  async markStatus(
    id: string,
    status: CrmConnectionStatus,
    errorCode?: string | null,
  ): Promise<CrmConnection> {
    return this.repo.markStatus(id, status, errorCode ?? null);
  }

  async touchLastSync(id: string): Promise<void> {
    await this.repo.touchLastSync(id);
  }

  async decrypt(connection: CrmConnection): Promise<DecryptedCrmCredentials> {
    const accessTokenPayload = this.crypto.decrypt(
      connection.accessTokenCiphertext,
    );
    const accessToken = (accessTokenPayload as { t?: string }).t;
    if (!accessToken) {
      throw new BadRequestException("corrupt access token for connection");
    }
    let refreshToken: string | null = null;
    if (connection.refreshTokenCiphertext) {
      const refreshPayload = this.crypto.decrypt(
        connection.refreshTokenCiphertext,
      );
      refreshToken = (refreshPayload as { t?: string }).t ?? null;
    }
    return { connection, accessToken, refreshToken };
  }

  /**
   * Returns credentials with a non-expired access token, refreshing
   * via OAuth if the current one is expired (or within REFRESH_SKEW_MS of expiry).
   */
  async getValidCredentials(
    connection: CrmConnection,
  ): Promise<DecryptedCrmCredentials> {
    const decrypted = await this.decrypt(connection);
    if (!this.isTokenExpired(connection)) return decrypted;
    return this.refreshTokens(connection, decrypted);
  }

  /**
   * Forces a token refresh regardless of expiry — used as the reactive path
   * when a provider call returns AUTH_EXPIRED.
   */
  async forceRefresh(
    connection: CrmConnection,
  ): Promise<DecryptedCrmCredentials> {
    const decrypted = await this.decrypt(connection);
    return this.refreshTokens(connection, decrypted);
  }

  /**
   * Runs a provider call with auto-refresh: gets valid credentials
   * (proactive refresh if expiry is near), and if the call still throws
   * AUTH_EXPIRED (e.g. the stored `tokenExpiresAt` was null but the
   * access token was actually expired), force-refreshes once and retries.
   */
  async runWithFreshCredentials<T>(
    connection: CrmConnection,
    fn: (creds: CrmCredentials) => Promise<T>,
  ): Promise<T> {
    let decrypted = await this.getValidCredentials(connection);
    try {
      return await fn(toCrmCredentials(decrypted));
    } catch (err) {
      if (err instanceof CrmError && err.code === "AUTH_EXPIRED") {
        decrypted = await this.forceRefresh(decrypted.connection);
        return fn(toCrmCredentials(decrypted));
      }
      throw err;
    }
  }

  private isTokenExpired(connection: CrmConnection): boolean {
    if (!connection.tokenExpiresAt) return false;
    return connection.tokenExpiresAt.getTime() - Date.now() <= REFRESH_SKEW_MS;
  }

  private async refreshLeaseCommand(command: () => Promise<boolean>) {
    if (!this.redis.isReady()) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        command(),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), REFRESH_LEASE_COMMAND_MS);
        }),
      ]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private async refreshTokens(
    connection: CrmConnection,
    current: DecryptedCrmCredentials,
  ): Promise<DecryptedCrmCredentials> {
    const key = `crm:refresh:${connection.id}`;
    const lease = randomUUID();
    const refreshInProgress = () =>
      new CrmError("TRANSIENT", true, "CRM token refresh in progress", 2000);
    if (
      !(await this.refreshLeaseCommand(() =>
        this.redis.setIfAbsent(key, lease, REFRESH_LEASE_SECONDS),
      ))
    )
      throw refreshInProgress();

    let lost = false;
    let renewing: Promise<boolean> | undefined;
    const renew = () => {
      if (lost) return Promise.resolve(false);
      renewing ??= this.refreshLeaseCommand(() =>
        this.redis.renewLease(key, lease, REFRESH_LEASE_SECONDS),
      )
        .then((held) => {
          lost = !held;
          return held;
        })
        .finally(() => {
          renewing = undefined;
        });
      return renewing;
    };
    const heartbeat = setInterval(renew, (REFRESH_LEASE_SECONDS * 1000) / 3);
    heartbeat.unref();
    try {
      const latest = await this.repo.findById(connection.id);
      if (
        !latest ||
        latest.status !== "active" ||
        latest.externalAccountId !== connection.externalAccountId
      ) {
        throw CrmError.auth("CRM connection changed");
      }
      if (latest.accessTokenCiphertext !== connection.accessTokenCiphertext)
        return this.decrypt(latest);
      if (!(await renew())) throw refreshInProgress();
      if (!current.refreshToken) {
        await this.repo.revokeCurrentTokens(
          connection.id,
          connection.accessTokenCiphertext,
          "NO_REFRESH_TOKEN",
        );
        throw CrmError.auth("no refresh token available");
      }
      return await this.exchangeRefreshToken(
        latest,
        { ...current, connection: latest },
        renew,
      );
    } finally {
      clearInterval(heartbeat);
      await renewing;
      // If Redis is unreachable, the lease expires on its own.
      await this.refreshLeaseCommand(() =>
        this.redis.compareAndSwap(key, lease, null),
      );
    }
  }

  private async exchangeRefreshToken(
    connection: CrmConnection,
    current: DecryptedCrmCredentials,
    renew: () => Promise<boolean>,
  ): Promise<DecryptedCrmCredentials> {
    const provider = this.registry.get(connection.provider);
    try {
      const tokens = await provider.refreshToken(
        current.refreshToken!,
        toCrmCredentials(current),
      );
      const location = tokens.providerMetadata?.locationId;
      if (location && location !== connection.externalAccountId) {
        throw CrmError.auth("CRM refresh returned a different account");
      }
      // A successful exchange may have consumed the stored refresh token.
      // Save its replacement under the ciphertext CAS even if Redis went away.
      const updated = await this.updateTokens(connection, {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken ?? current.refreshToken,
        expiresAt: tokens.expiresAt ?? null,
        providerMetadata: tokens.providerMetadata
          ? {
              ...toCrmCredentials(current).providerMetadata,
              ...tokens.providerMetadata,
            }
          : undefined,
      });
      if (!updated)
        throw new CrmError(
          "TRANSIENT",
          true,
          "CRM connection changed during token refresh",
        );
      this.logger.log(`refreshed tokens for connection ${connection.id}`);
      return {
        connection: updated,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken ?? current.refreshToken,
      };
    } catch (err) {
      if (err instanceof CrmError && provider.isRefreshFailureTerminal(err)) {
        if (!(await renew()))
          throw new CrmError("TRANSIENT", true, "CRM refresh lease changed");
        await this.repo.revokeCurrentTokens(
          connection.id,
          connection.accessTokenCiphertext,
          err.code,
        );
      }
      throw err;
    }
  }

  async assertAccess(
    ctx: OwnershipContext,
    connection: CrmConnection,
  ): Promise<void> {
    if (connection.scope === "organization") {
      if (
        !ctx.organizationId ||
        connection.organizationId !== ctx.organizationId
      ) {
        throw new NotFoundException("connection not found");
      }
      return;
    }
    if (
      connection.userId !== ctx.userId ||
      connection.organizationId !== null
    ) {
      throw new NotFoundException("connection not found");
    }
  }

  async disconnect(ctx: OwnershipContext, id: string): Promise<void> {
    const conn = await this.repo.findById(id);
    if (!conn) throw new NotFoundException("connection not found");
    await this.assertAccess(ctx, conn);
    await this.repo.markStatus(id, "disconnected");
  }

  async remove(ctx: OwnershipContext, id: string): Promise<void> {
    const conn = await this.repo.findById(id);
    if (!conn) throw new NotFoundException("connection not found");
    await this.assertAccess(ctx, conn);
    await this.repo.remove(id);
  }
}
