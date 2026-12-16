import {
  Body,
  Controller,
  Get,
  HttpException,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { Public } from "@ringee/platform";
import { McpAccessService, type McpOAuthCaller } from "@ringee/services";
import type { Request, Response } from "express";
import { McpOAuthMetadata } from "../../mcp/mcp-oauth.metadata";
import { McpService } from "../../mcp/mcp.service";
import { readAgentCredential } from "../guards/mcp-auth.guard";

const GLOBAL_PREFIX = "/api";

/**
 * The ChatGPT app's route (MCP-010), kept while ChatGPT moves to the
 * canonical endpoint (`POST /api/mcp`, which serves the same cards):
 *
 *   GET  /api/mcp/chatgpt/sse        (open the stream)
 *   POST /api/mcp/chatgpt/messages   (JSON-RPC messages)
 *
 * The app's MCP server (`apps/chatgpt-app`, the protected resource ChatGPT
 * signs in for) opens this route with the caller's OAuth access token. It is
 * verified by the shared MCP authentication layer — the same as on the
 * canonical endpoint — and resolves to the user's active workspace. The token
 * must have been issued for the app's server (`chatgptAppResources`): one for
 * the canonical endpoint or any other resource is refused, so each endpoint
 * takes only its own tokens. Transitionally, a token without an audience is
 * accepted, whenever it was issued: Clerk omits the audience while Include
 * Audience is off or when a client sends no `resource`.
 *
 * `@Public()` skips the Clerk session guard so the 401 can carry an OAuth
 * challenge. A Clerk session token is not an MCP credential and is refused.
 */
@Controller("/mcp/chatgpt")
export class McpChatgptController {
  constructor(
    private readonly mcpService: McpService,
    private readonly mcpAccess: McpAccessService,
    private readonly oauth: McpOAuthMetadata,
  ) {}

  // ── OAuth discovery (RFC 9728 protected-resource metadata) ────────────

  /**
   * Describes the ChatGPT app's own server — the resource whose tokens this
   * route accepts — the same document that server publishes.
   */
  @Public()
  @Get(".well-known/oauth-protected-resource")
  oauthProtectedResource() {
    const resource = this.oauth.chatgptAppResource;
    if (!resource) {
      throw new NotFoundException(
        "No OAuth resource is configured for the ChatGPT app.",
      );
    }
    return this.oauth.document(resource);
  }

  // ── MCP transport ─────────────────────────────────────────────────────

  @Public()
  @Get("sse")
  async sse(@Req() req: Request, @Res() res: Response) {
    const caller = await this.resolveCaller(req, res);
    await this.mcpService.openSseSession(
      caller.ctx,
      `${GLOBAL_PREFIX}/mcp/chatgpt/messages`,
      res,
      oauthMeta(caller),
      caller.role,
    );
  }

  @Public()
  @Post("messages")
  async messages(
    @Query("sessionId") sessionId: string,
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: unknown,
  ) {
    const caller = await this.resolveCaller(req, res);
    if (!sessionId) {
      throw new HttpException("Missing sessionId", 400);
    }
    await this.mcpService.handlePostMessage(
      caller.ctx,
      sessionId,
      req,
      res,
      body,
      oauthMeta(caller),
      caller.role,
    );
  }

  // ── Auth resolution ───────────────────────────────────────────────────

  /**
   * The caller behind the request's OAuth access token, in their active
   * workspace with their role there (DP-201). Throws 401 with an OAuth
   * challenge for a missing or refused token, 403 for an account that may
   * not act (blocked, phone verification owed), 503 when the authorization
   * server cannot be asked.
   */
  private async resolveCaller(
    req: Request,
    res: Response,
  ): Promise<McpOAuthCaller> {
    let token: string | undefined;
    try {
      const credential = readAgentCredential(req);
      token =
        credential?.header === "authorization" ? credential.value : undefined;
    } catch {
      token = undefined;
    }
    if (!token) {
      this.challenge(res);
      throw new UnauthorizedException("Unauthorized");
    }
    try {
      return await this.mcpAccess.authenticateOAuthToken(token, {
        oneOf: this.oauth.chatgptAppResources,
        orUnbound: true,
      });
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        this.challenge(res, "The access token is invalid or expired.");
      }
      throw error;
    }
  }

  /** Points OAuth clients at the app's own server, whose tokens this route takes. */
  private challenge(res: Response, refused?: string): void {
    res.setHeader(
      "WWW-Authenticate",
      this.oauth.challenge(this.oauth.chatgptAppResource, refused),
    );
  }
}

function oauthMeta(caller: McpOAuthCaller) {
  return {
    authMethod: "oauth" as const,
    oauthClientId: caller.oauth.clientId,
    oauthOrganizations: caller.oauth.organizations,
    via: "chatgpt_app" as const,
  };
}
