import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import { CrmProviderType, CrmSyncStatus } from "@ringee/database";
import {
  CrmCallLogService,
  CrmOAuthService,
  CrmOdooConnectionService,
  CrmStatusService,
  CrmConnectionService,
  CrmContactSyncService,
  CrmCompanySyncService,
  CrmNoteSyncService,
  CrmTaskSyncService,
  CrmMatchingService,
  CrmFieldMappingService,
  CrmBulkSyncService,
  CrmMemberLinkService,
  CrmSyncService,
} from "@ringee/services";
import {
  createOwnershipContext,
  CurrentUser,
  CurrentUserData,
  OrgAdminOnly,
  Public,
  verifyGoHighLevelWebhook,
  verifyHubSpotWebhook,
  verifyMondayWebhook,
  verifyPipedriveIframe,
} from "@ringee/platform";
import { apiConfiguration } from "@ringee/configuration";
import type { Request, Response } from "express";

/**
 * Holds the CRM OAuth state's browser binding (see
 * `CrmOAuthService.createAuthorizationUrl`): set on the response that starts
 * the round-trip, required by the provider's callback.
 */
const CRM_OAUTH_COOKIE = "ringee_crm_oauth";
const CRM_OAUTH_COOKIE_TTL_MS = 10 * 60 * 1000;

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return null;
    }
  }

  return null;
}

function frontendUrl(): string {
  return (
    (apiConfiguration.FRONTEND_URL as string | undefined) ||
    "http://localhost:4200"
  );
}

@Controller("crm")
@OrgAdminOnly()
export class CrmController {
  constructor(
    private readonly oauth: CrmOAuthService,
    private readonly odooConnections: CrmOdooConnectionService,
    private readonly connections: CrmConnectionService,
    private readonly status: CrmStatusService,
    private readonly callLog: CrmCallLogService,
    private readonly contactSync: CrmContactSyncService,
    private readonly companySync: CrmCompanySyncService,
    private readonly noteSync: CrmNoteSyncService,
    private readonly taskSync: CrmTaskSyncService,
    private readonly matching: CrmMatchingService,
    private readonly fieldMappings: CrmFieldMappingService,
    private readonly bulkSync: CrmBulkSyncService,
    private readonly memberLinks: CrmMemberLinkService,
    private readonly sync: CrmSyncService,
  ) {}

  // ── Connections ──────────────────────────────────────────────────────

  @Get("connections")
  async listConnections(@CurrentUser() user: CurrentUserData) {
    const ctx = createOwnershipContext(user);
    return this.status.listConnections(ctx);
  }

  /** The CRMs open to new connections. The catalog shows the rest as soon. */
  @Get("providers")
  listProviders(): { connectable: CrmProviderType[] } {
    return { connectable: this.connections.listConnectable() };
  }

  @Public()
  @Post("pipedrive/dialer/verify")
  @HttpCode(204)
  async verifyPipedriveDialer(
    @Body()
    body: { token?: string; companyId?: string; userId?: string } | undefined,
  ): Promise<void> {
    const verified = await verifyPipedriveIframe(
      body?.token,
      { companyId: body?.companyId, userId: body?.userId },
      apiConfiguration.PIPEDRIVE_DIALER_JWT_SECRET ||
        apiConfiguration.PIPEDRIVE_OAUTH_CLIENT_SECRET,
    );
    if (!verified)
      throw new UnauthorizedException("invalid Pipedrive dialer session");
  }

  @Public()
  @Post("monday/webhook")
  @HttpCode(200)
  async mondayWebhook(
    @Body() body: unknown,
    @Headers("authorization") authorization: string | undefined,
  ) {
    const base = apiConfiguration.BACKEND_URL?.replace(/\/$/, "");
    const event = await verifyMondayWebhook(
      body,
      authorization,
      apiConfiguration.MONDAY_WEBHOOK_SIGNING_SECRET,
      base ? `${base}/api/crm/monday/webhook` : "",
    );
    if (!event) throw new UnauthorizedException("invalid monday webhook");
    if (event === "ignored") return { ok: true };
    if ("challenge" in event) return event;
    await this.sync.enqueueRecordRefreshes("monday", [event]);
    return { ok: true };
  }

  @Public()
  @Post("gohighlevel/webhook")
  @HttpCode(204)
  async goHighLevelWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers("x-ghl-signature") signature: string | undefined,
  ): Promise<void> {
    const event = verifyGoHighLevelWebhook(req.rawBody, signature);
    if (event) await this.sync.enqueueRecordRefreshes("gohighlevel", [event]);
  }

  @Public()
  @Post("hubspot/webhook")
  @HttpCode(204)
  async hubSpotWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers("x-hubspot-signature-v3") signatureV3: string | undefined,
    @Headers("x-hubspot-request-timestamp") timestamp: string | undefined,
    @Headers("x-hubspot-signature-version") version: string | undefined,
    @Headers("x-hubspot-signature") signatureV1: string | undefined,
  ): Promise<void> {
    const events = verifyHubSpotWebhook(
      req.rawBody,
      { signatureV3, timestamp, version, signatureV1 },
      {
        clientSecret: apiConfiguration.HUBSPOT_OAUTH_CLIENT_SECRET,
        backendUrl: apiConfiguration.BACKEND_URL,
      },
    );
    await this.sync.enqueueRecordRefreshes("hubspot", events);
  }

  @Delete("connections/:id")
  async disconnect(
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    await this.connections.disconnect(ctx, id);
    return { ok: true };
  }

  @Post("connections/:id/forget")
  async forget(@Param("id") id: string, @CurrentUser() user: CurrentUserData) {
    const ctx = createOwnershipContext(user);
    await this.connections.remove(ctx, id);
    return { ok: true };
  }

  @Post("connections/:id/sync")
  async triggerSync(
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    const conn = await this.connections.findById(id);
    if (!conn) throw new BadRequestException("connection not found");
    await this.connections.assertAccess(ctx, conn);
    const result = await this.bulkSync.syncConnection(conn);
    return { ok: true, ...result };
  }

  // ── OAuth ────────────────────────────────────────────────────────────

  @Get(":provider/oauth/start")
  async oauthStart(
    @Param("provider") provider: string,
    @Query("scope") scope: "personal" | "organization" | undefined,
    @Query("redirect") redirect: string | undefined,
    @Query("accountHost") accountHost: unknown,
    @Query("contactBoardId") contactBoardId: unknown,
    @Query("companyBoardId") companyBoardId: unknown,
    @Query("taskBoardId") taskBoardId: unknown,
    @CurrentUser() user: CurrentUserData,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ url: string }> {
    const validProviders: CrmProviderType[] = [
      "attio",
      "hubspot",
      "pipedrive",
      "gohighlevel",
      "kommo",
      "zoho",
      "capsule",
      "monday",
      "bitrix24",
      "salesforce",
    ];
    if (!validProviders.includes(provider as CrmProviderType)) {
      throw new BadRequestException(
        `unknown or non-oauth provider: ${provider}`,
      );
    }
    const metadata =
      (provider === "bitrix24" && { portal: accountHost }) ||
      (provider === "monday" && {
        contactBoardId,
        companyBoardId,
        taskBoardId,
      }) ||
      undefined;
    if (
      metadata &&
      Object.values(metadata).some(
        (value) =>
          value !== undefined &&
          (typeof value !== "string" || value.length > 253),
      )
    ) {
      throw new BadRequestException("invalid CRM account settings");
    }
    const ctx = createOwnershipContext(user);
    const { url, browserBinding } = await this.oauth.createAuthorizationUrl(
      ctx,
      {
        provider: provider as CrmProviderType,
        scope,
        redirectFrontendUrl: redirect,
        providerMetadata: metadata,
      },
    );
    res.cookie(CRM_OAUTH_COOKIE, browserBinding, {
      httpOnly: true,
      secure: (apiConfiguration.BACKEND_URL ?? "").startsWith("https://"),
      sameSite: "lax",
      path: "/",
      maxAge: CRM_OAUTH_COOKIE_TTL_MS,
    });
    return { url };
  }

  // ── Odoo credential connect (both 14–18 and 19+) ─────────────────────

  @Post(":provider/api-key/connect")
  async connectApiKey(
    @Param("provider") provider: string,
    @Body()
    body:
      | {
          accountHost?: string;
          apiKey?: string;
          scope?: "personal" | "organization";
        }
      | undefined,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = this.buildScopedCtx(user, body?.scope);
    const connection = await this.connections.connectApiKey(
      ctx,
      provider as CrmProviderType,
      body?.accountHost,
      body?.apiKey,
    );
    await this.triggerInitialBulkSync(connection.id);
    return { ok: true, connection };
  }

  @Post("odoo_14_18/connect")
  async connectOdooLegacy(
    @Body()
    body: {
      baseUrl?: string;
      database?: string;
      login?: string;
      apiKey?: string;
      scope?: "personal" | "organization";
    },
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = this.buildScopedCtx(user, body.scope);
    const result = await this.odooConnections.connect(ctx, {
      provider: "odoo_14_18",
      baseUrl: body.baseUrl ?? "",
      database: body.database ?? "",
      login: body.login ?? "",
      apiKey: body.apiKey ?? "",
    });
    if (result.ok) await this.triggerInitialBulkSync(result.connection.id);
    return result;
  }

  @Post("odoo_19_plus/connect")
  async connectOdooJson2(
    @Body()
    body: {
      baseUrl?: string;
      database?: string;
      login?: string;
      apiKey?: string;
      scope?: "personal" | "organization";
    },
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = this.buildScopedCtx(user, body.scope);
    const result = await this.odooConnections.connect(ctx, {
      provider: "odoo_19_plus",
      baseUrl: body.baseUrl ?? "",
      database: body.database ?? "",
      login: body.login?.trim() ? body.login : undefined,
      apiKey: body.apiKey ?? "",
    });
    if (result.ok) await this.triggerInitialBulkSync(result.connection.id);
    return result;
  }

  /**
   * Fire-and-forget bulk sync trigger used by every connect endpoint.
   * We look up the freshly-persisted connection and hand it to the
   * bulk sync service; any failure is logged but never bubbled up to
   * the user (the connection is still valid — they can retry manually).
   */
  private async triggerInitialBulkSync(connectionId: string): Promise<void> {
    const conn = await this.connections.findById(connectionId);
    if (!conn) return;
    this.bulkSync.syncConnection(conn).catch(() => {});
  }

  /**
   * Builds an OwnershipContext that honors the user-selected scope:
   *  - scope="personal" always strips organizationId so the connection
   *    is created as personal, even when the user is browsing inside
   *    an org.
   *  - scope="organization" requires the user to be in an org.
   *  - omitted falls back to the default (org if present, personal
   *    otherwise).
   */
  private buildScopedCtx(
    user: CurrentUserData,
    scope: "personal" | "organization" | undefined,
  ) {
    const ctx = createOwnershipContext(user);
    if (scope === "organization") {
      if (!ctx.organizationId) {
        throw new BadRequestException(
          "cannot create organization-scoped connection without an active organization",
        );
      }
      return ctx;
    }
    if (scope === "personal") {
      return { ...ctx, organizationId: null };
    }
    return ctx;
  }

  @Public()
  @Get(":provider/oauth/callback")
  async oauthCallback(
    @Param("provider") provider: string,
    @Query("code") code: string,
    @Query("state") state: string,
    @Query("error") providerError: string | undefined,
    @Query("referer") accountHost: string | undefined,
    @Query("location") location: string | undefined,
    @Query("iss") issuer: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const base = frontendUrl().replace(/\/$/, "");
    const browserBinding = readCookie(req, CRM_OAUTH_COOKIE);
    res.clearCookie(CRM_OAUTH_COOKIE, { path: "/" });
    const providerParam = encodeURIComponent(provider);

    if (providerError) {
      return res.redirect(
        `${base}/dashboard/settings/integrations?crm=error&provider=${providerParam}&reason=${encodeURIComponent(
          providerError,
        )}`,
      );
    }
    if (
      typeof code !== "string" ||
      !code ||
      code.length > 4096 ||
      typeof state !== "string" ||
      !state
    ) {
      return res.redirect(
        `${base}/dashboard/settings/integrations?crm=error&provider=${providerParam}&reason=missing_code`,
      );
    }
    try {
      const result = await this.oauth.handleCallback(
        provider as CrmProviderType,
        code,
        state,
        browserBinding,
        { accountHost, location, issuer },
      );

      await this.triggerInitialBulkSync(result.connectionId);

      const target = result.redirectFrontendUrl
        ? `${result.redirectFrontendUrl}`
        : `${base}/dashboard/settings/integrations`;
      const sep = target.includes("?") ? "&" : "?";
      return res.redirect(
        `${target}${sep}crm=connected&provider=${providerParam}&connectionId=${result.connectionId}`,
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : "oauth_failed";

      return res.redirect(
        `${base}/dashboard/settings/integrations?crm=error&provider=${providerParam}&reason=${encodeURIComponent(
          reason,
        )}`,
      );
    }
  }

  // ── Sync status ──────────────────────────────────────────────────────

  @Get("connections/:id/syncs")
  async listSyncs(
    @Param("id") id: string,
    @Query("status") status: string | undefined,
    @Query("limit") limit: string | undefined,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    const parsedStatus = status
      ? (status.split(",").filter(Boolean) as CrmSyncStatus[])
      : undefined;
    return this.status.listRecentSyncs(ctx, id, {
      status: parsedStatus,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get("calls/:callId/syncs")
  async listSyncsForCall(
    @Param("callId") callId: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    return this.status.listSyncsForCall(ctx, callId);
  }

  @Post("syncs/:id/retry")
  async retrySync(
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    await this.callLog.manualRetry(createOwnershipContext(user), id);
    return { ok: true };
  }

  // ── Match resolution ────────────────────────────────────────────────

  @Post("syncs/:id/resolve")
  async resolveMatch(
    @Param("id") id: string,
    @Body()
    body: {
      externalId: string;
      externalType: "person" | "company";
    },
    @CurrentUser() user: CurrentUserData,
  ) {
    if (!body.externalId || !body.externalType) {
      throw new BadRequestException("externalId and externalType required");
    }
    await this.matching.resolveAmbiguousMatch(
      createOwnershipContext(user),
      id,
      body.externalId,
      body.externalType,
    );
    return { ok: true };
  }

  // ── Contact sync (inbound) ─────────────────────────────────────────

  @Post("connections/:id/sync-contact")
  async syncContact(
    @Param("id") connectionId: string,
    @Body() body: { externalId: string },
    @CurrentUser() user: CurrentUserData,
  ) {
    if (!body.externalId) {
      throw new BadRequestException("externalId required");
    }
    const ctx = createOwnershipContext(user);
    const conn = await this.connections.findById(connectionId);
    if (!conn) throw new BadRequestException("connection not found");
    await this.connections.assertAccess(ctx, conn);
    return this.contactSync.syncFromCrm(conn, body.externalId, ctx);
  }

  // ── Company sync (inbound) ─────────────────────────────────────────

  @Post("connections/:id/sync-company")
  async syncCompany(
    @Param("id") connectionId: string,
    @Body() body: { externalId: string },
    @CurrentUser() user: CurrentUserData,
  ) {
    if (!body.externalId) {
      throw new BadRequestException("externalId required");
    }
    const ctx = createOwnershipContext(user);
    const conn = await this.connections.findById(connectionId);
    if (!conn) throw new BadRequestException("connection not found");
    await this.connections.assertAccess(ctx, conn);
    return this.companySync.syncFromCrm(conn, body.externalId, ctx);
  }

  // ── Note sync (outbound) ───────────────────────────────────────────

  @Post("contacts/:contactId/sync-note")
  async syncNote(
    @Param("contactId") contactId: string,
    @Body() body: { title?: string; body: string },
    @CurrentUser() user: CurrentUserData,
  ) {
    if (!body.body) throw new BadRequestException("body required");
    const ctx = createOwnershipContext(user);
    await this.noteSync.enqueueNote(ctx, {
      contactId,
      title: body.title,
      body: body.body,
    });
    return { ok: true };
  }

  // ── Task sync (outbound) ───────────────────────────────────────────

  @Post("contacts/:contactId/sync-task")
  async syncTask(
    @Param("contactId") contactId: string,
    @Body()
    body: {
      title: string;
      body?: string;
      dueAt?: string;
      assigneeEmail?: string;
    },
    @CurrentUser() user: CurrentUserData,
  ) {
    if (!body.title) throw new BadRequestException("title required");
    const ctx = createOwnershipContext(user);
    await this.taskSync.enqueueTask(ctx, {
      contactId,
      title: body.title,
      body: body.body,
      dueAt: body.dueAt ? new Date(body.dueAt) : undefined,
      assigneeEmail: body.assigneeEmail,
    });
    return { ok: true };
  }

  // ── Field mappings ─────────────────────────────────────────────────

  @Get("connections/:id/field-mappings")
  async listFieldMappings(
    @Param("id") connectionId: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    const conn = await this.connections.findById(connectionId);
    if (!conn) throw new BadRequestException("connection not found");
    await this.connections.assertAccess(ctx, conn);
    // Full rows for every entity and direction: the settings tab groups them
    // by entity and shows each direction. The resolved contact/bidirectional
    // subset this used to return had no id, entity or direction at all.
    return this.fieldMappings.listMappings(connectionId);
  }

  @Post("connections/:id/field-mappings/seed")
  async seedFieldMappings(
    @Param("id") connectionId: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    const conn = await this.connections.findById(connectionId);
    if (!conn) throw new BadRequestException("connection not found");
    await this.connections.assertAccess(ctx, conn);
    await this.fieldMappings.seedDefaultMappings(connectionId, conn.provider);
    return { ok: true };
  }

  // ── Provider metadata ──────────────────────────────────────────────

  @Get("connections/:id/lists")
  async listCrmLists(
    @Param("id") connectionId: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    const conn = await this.connections.findById(connectionId);
    if (!conn) throw new BadRequestException("connection not found");
    await this.connections.assertAccess(ctx, conn);
    return this.connections.listLists(conn);
  }

  @Get("connections/:id/members")
  async listCrmMembers(
    @Param("id") connectionId: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    const ctx = createOwnershipContext(user);
    const conn = await this.connections.findById(connectionId);
    if (!conn) throw new BadRequestException("connection not found");
    await this.connections.assertAccess(ctx, conn);
    try {
      return await this.connections.listMembers(conn);
    } catch {
      return [];
    }
  }

  // ── Member links (Ringee member → CRM user) ────────────────────────

  @Get("connections/:id/member-links")
  async listMemberLinks(
    @Param("id", ParseUUIDPipe) connectionId: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.memberLinks.list(createOwnershipContext(user), connectionId);
  }

  /** `crmMemberId: null` links the member to nobody. */
  @Put("connections/:id/member-links/:userId")
  async setMemberLink(
    @Param("id", ParseUUIDPipe) connectionId: string,
    @Param("userId", ParseUUIDPipe) memberUserId: string,
    @Body() body: { crmMemberId?: string | null },
    @CurrentUser() user: CurrentUserData,
  ) {
    const crmMemberId = body?.crmMemberId;
    if (
      crmMemberId !== null &&
      (typeof crmMemberId !== "string" || !crmMemberId.trim())
    ) {
      throw new BadRequestException(
        "crmMemberId must be a CRM user id, or null for nobody",
      );
    }
    return this.memberLinks.link(
      createOwnershipContext(user),
      connectionId,
      memberUserId,
      crmMemberId === null ? null : crmMemberId.trim(),
    );
  }

  /** Back to linking the member by e-mail. */
  @Delete("connections/:id/member-links/:userId")
  async clearMemberLink(
    @Param("id", ParseUUIDPipe) connectionId: string,
    @Param("userId", ParseUUIDPipe) memberUserId: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.memberLinks.unlink(
      createOwnershipContext(user),
      connectionId,
      memberUserId,
    );
  }
}
