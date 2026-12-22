import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  CurrentUser,
  CurrentUserData,
  Public,
  OwnershipContext,
} from "@ringee/platform";
import { apiConfiguration } from "@ringee/configuration";
import {
  McpAccessService,
  PersonalApiKeyService,
  type McpApiKeyCaller,
} from "@ringee/services";
import type { Request, Response } from "express";
import { McpOAuthMetadata } from "../../mcp/mcp-oauth.metadata";
import { CLAUDE_DIRECTORY_SURFACE } from "../../mcp/mcp.directory";
import { McpService } from "../../mcp/mcp.service";
import {
  McpAuthGuard,
  McpDirectoryAuthGuard,
  type McpAuthRequest,
} from "../guards/mcp-auth.guard";
import {
  PersonalApiKeyGuard,
  type PersonalApiKeyRequest,
} from "../guards/personal-api-key.guard";

const GLOBAL_PREFIX = "/api";

@Controller("/mcp")
export class McpController {
  constructor(
    private readonly mcpService: McpService,
    private readonly apiKeys: PersonalApiKeyService,
    private readonly mcpAccess: McpAccessService,
    private readonly oauth: McpOAuthMetadata,
  ) {}

  // ──────────────────────────────────────────────────────────────────────
  //  Connection info for the authenticated user
  //  GET /api/mcp/connection-info
  //
  //  `endpoint` accepts OAuth and API keys; `sseEndpoint` accepts API keys.
  //  `url` is kept for dashboard compatibility. Old id-based URLs return 410.
  // ──────────────────────────────────────────────────────────────────────

  @Get("connection-info")
  async connectionInfo(@CurrentUser() user: CurrentUserData) {
    if (!user) {
      throw new HttpException("Unauthorized", 401);
    }

    const baseUrl = (apiConfiguration.BACKEND_URL || "").replace(/\/+$/, "");
    const endpoint = `${baseUrl}${GLOBAL_PREFIX}/mcp`;
    const organizationId = user.activeOrgId || null;

    return {
      mode: organizationId
        ? ("organization" as const)
        : ("freelancer" as const),
      userId: user.id,
      organizationId,
      url: null,
      endpoint,
      sseEndpoint: `${endpoint}/sse`,
      oauthOffered: this.oauth.oauthOffered,
    };
  }

  /**
   * A connection URL for clients that can be given a URL but cannot use OAuth
   * or send a key in a header. It carries a revocable personal API key and is
   * shown once.
   */
  @Post("connector-url")
  async createConnectorUrl(@CurrentUser() user: CurrentUserData) {
    if (!user) {
      throw new HttpException("Unauthorized", 401);
    }
    const created = await this.apiKeys.create(user.id, "Connector URL");
    const base = `${(apiConfiguration.BACKEND_URL || "").replace(/\/+$/, "")}${GLOBAL_PREFIX}/mcp/k/${created.key}`;
    return {
      keyId: created.id,
      prefix: created.prefix,
      /** For SSE clients, including existing Claude Code plugin installs. */
      url: `${base}/sse`,
      /** Streamable HTTP, for clients that speak it. */
      streamableUrl: base,
    };
  }

  // ──────────────────────────────────────────────────────────────────────
  //  Key-in-URL endpoint (connector URLs)
  //  POST /api/mcp/k/:key              Streamable HTTP, stateless
  //  GET  /api/mcp/k/:key/sse          SSE
  //  POST /api/mcp/k/:key/messages
  //
  //  `@Public()` only to skip the Clerk guard: the personal API key in the
  //  path is the proof, exactly as in the Authorization header. Declared
  //  before the id-based routes, whose `:userId/:organizationId` pattern
  //  would otherwise claim `k/<key>`.
  // ──────────────────────────────────────────────────────────────────────

  @Public()
  @Post("k/:key")
  async keyStreamable(
    @Param("key") key: string,
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: unknown,
  ) {
    const caller = await this.mcpAccess.authenticateApiKey(key);
    await this.mcpService.handleStreamableRequest(caller, req, res, body);
  }

  @Public()
  @Get("k/:key/sse")
  async keySse(@Param("key") key: string, @Res() res: Response) {
    const caller = await this.mcpAccess.authenticateApiKey(key);
    await this.mcpService.openSseSession(
      caller.ctx,
      `${GLOBAL_PREFIX}/mcp/k/${key}/messages`,
      res,
      keyMeta(caller),
      caller.role,
    );
  }

  @Public()
  @Post("k/:key/messages")
  async keyMessages(
    @Param("key") key: string,
    @Query("sessionId") sessionId: string,
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: unknown,
  ) {
    if (!sessionId) {
      throw new HttpException("Missing sessionId", 400);
    }
    const caller = await this.mcpAccess.authenticateApiKey(key);
    await this.mcpService.handlePostMessage(
      caller.ctx,
      sessionId,
      req,
      res,
      body,
      keyMeta(caller),
      caller.role,
    );
  }

  // ──────────────────────────────────────────────────────────────────────
  //  The canonical MCP endpoint (MCP-010)
  //  POST /api/mcp            Streamable HTTP, stateless — API key OR OAuth
  //  GET  /api/mcp/sse        SSE, for clients without Streamable HTTP — API key
  //  POST /api/mcp/messages
  //
  //  `@Public()` only to skip the Clerk session guard. `McpAuthGuard` is the
  //  proof on the Streamable endpoint: a personal API key
  //  (`Authorization: Bearer ringee_sk_…`) or an OAuth access token issued
  //  for this resource; its 401 tells OAuth clients where to sign in
  //  (`/.well-known/oauth-protected-resource/api/mcp`). The SSE transport is
  //  deprecated and takes API keys only (`PersonalApiKeyGuard`). The workspace
  //  is the user's active MCP workspace, re-resolved on every request.
  // ──────────────────────────────────────────────────────────────────────

  @Public()
  @UseGuards(McpAuthGuard)
  @Post()
  async streamable(
    @Req() req: McpAuthRequest,
    @Res() res: Response,
    @Body() body: unknown,
  ) {
    await this.mcpService.handleStreamableRequest(
      req.mcpCaller,
      req,
      res,
      body,
    );
  }

  /**
   * Stateless server: no standalone SSE stream (GET) and no session to
   * terminate (DELETE). 405 is the spec's answer for both.
   */
  @Public()
  @Get()
  streamableGet(@Res() res: Response) {
    this.methodNotAllowed(res);
  }

  @Public()
  @Delete()
  streamableDelete(@Res() res: Response) {
    this.methodNotAllowed(res);
  }

  // ──────────────────────────────────────────────────────────────────────
  //  The endpoint listed in Claude's Connectors Directory (MCP-011)
  //  POST /api/mcp/directory
  //
  //  `@Public()` only to skip the Clerk session guard: `McpDirectoryAuthGuard`
  //  is the same proof as above, for this endpoint's own OAuth resource. It
  //  serves the tools and descriptions of `CLAUDE_DIRECTORY_SURFACE`.
  // ──────────────────────────────────────────────────────────────────────

  @Public()
  @UseGuards(McpDirectoryAuthGuard)
  @Post("directory")
  async directory(
    @Req() req: McpAuthRequest,
    @Res() res: Response,
    @Body() body: unknown,
  ) {
    await this.mcpService.handleStreamableRequest(
      req.mcpCaller,
      req,
      res,
      body,
      CLAUDE_DIRECTORY_SURFACE,
    );
  }

  @Public()
  @Get("directory")
  directoryGet(@Res() res: Response) {
    this.methodNotAllowed(res);
  }

  @Public()
  @Delete("directory")
  directoryDelete(@Res() res: Response) {
    this.methodNotAllowed(res);
  }

  @Public()
  @UseGuards(PersonalApiKeyGuard)
  @Get("sse")
  async apiKeySse(@Req() req: PersonalApiKeyRequest, @Res() res: Response) {
    const { ctx, apiKey, role } = req.personalApiKeyAuth;
    await this.mcpService.openSseSession(
      ctx,
      `${GLOBAL_PREFIX}/mcp/messages`,
      res,
      {
        authMethod: "api_key",
        apiKeyId: apiKey.id,
        apiKeySource: apiKey.source,
      },
      role,
    );
  }

  @Public()
  @UseGuards(PersonalApiKeyGuard)
  @Post("messages")
  async apiKeyMessages(
    @Query("sessionId") sessionId: string,
    @Req() req: PersonalApiKeyRequest,
    @Res() res: Response,
    @Body() body: unknown,
  ) {
    if (!sessionId) {
      throw new HttpException("Missing sessionId", 400);
    }
    const { ctx, apiKey, role } = req.personalApiKeyAuth;
    await this.mcpService.handlePostMessage(
      ctx,
      sessionId,
      req,
      res,
      body,
      {
        authMethod: "api_key",
        apiKeyId: apiKey.id,
        apiKeySource: apiKey.source,
      },
      role,
    );
  }

  // ──────────────────────────────────────────────────────────────────────
  //  Single-id endpoint (freelancer or org id fallback)
  //  /api/mcp/:id/sse
  //  /api/mcp/:id/messages
  // ──────────────────────────────────────────────────────────────────────

  @Public()
  @Get(":id/sse")
  async sse(@Param("id") id: string, @Res() res: Response) {
    const ctx = await this.resolveContextById(id);
    await this.mcpService.openSseSession(
      ctx,
      `${GLOBAL_PREFIX}/mcp/${id}/messages`,
      res,
    );
  }

  @Public()
  @Post(":id/messages")
  async messages(
    @Param("id") id: string,
    @Query("sessionId") sessionId: string,
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: unknown,
  ) {
    if (!sessionId) {
      throw new HttpException("Missing sessionId", 400);
    }
    const ctx = await this.resolveContextById(id);
    await this.mcpService.handlePostMessage(ctx, sessionId, req, res, body);
  }

  // ──────────────────────────────────────────────────────────────────────
  //  Org-scoped endpoint (explicit user + organization)
  //  /api/mcp/:userId/:organizationId/sse
  //  /api/mcp/:userId/:organizationId/messages
  // ──────────────────────────────────────────────────────────────────────

  @Public()
  @Get(":userId/:organizationId/sse")
  async sseOrg(
    @Param("userId") userId: string,
    @Param("organizationId") organizationId: string,
    @Res() res: Response,
  ) {
    const ctx = await this.resolveOrgContext(userId, organizationId);
    await this.mcpService.openSseSession(
      ctx,
      `${GLOBAL_PREFIX}/mcp/${userId}/${organizationId}/messages`,
      res,
    );
  }

  @Public()
  @Post(":userId/:organizationId/messages")
  async messagesOrg(
    @Param("userId") userId: string,
    @Param("organizationId") organizationId: string,
    @Query("sessionId") sessionId: string,
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: unknown,
  ) {
    if (!sessionId) {
      throw new HttpException("Missing sessionId", 400);
    }
    const ctx = await this.resolveOrgContext(userId, organizationId);

    await this.mcpService.handlePostMessage(ctx, sessionId, req, res, body);
  }

  private methodNotAllowed(res: Response): void {
    res
      .status(405)
      .setHeader("Allow", "POST")
      .json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed." },
        id: null,
      });
  }

  // ──────────────────────────────────────────────────────────────────────
  //  Context resolution
  // ──────────────────────────────────────────────────────────────────────

  /** Old routes remain only to explain migration; UUIDs never authenticate. */
  private async resolveContextById(_id: string): Promise<OwnershipContext> {
    return retiredConnector();
  }

  private async resolveOrgContext(
    _userId: string,
    _organizationId: string,
  ): Promise<OwnershipContext> {
    return retiredConnector();
  }
}

function retiredConnector(): never {
  throw new HttpException(
    "This Ringee connection URL was retired. Create a new one in Ringee → Integrations → Connectors, or use an API key.",
    410,
  );
}

function keyMeta(caller: McpApiKeyCaller) {
  return {
    authMethod: "api_key" as const,
    apiKeyId: caller.apiKey.id,
    apiKeySource: caller.apiKey.source,
  };
}
