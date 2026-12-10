import {
  Body,
  Controller,
  Get,
  HttpException,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { Public, OwnershipContext } from "@ringee/platform";
import { apiConfiguration } from "@ringee/configuration";
import { OrganizationService, UserService } from "@ringee/services";
import { getAuth } from "@clerk/express";
import type { Request, Response } from "express";
import { McpService } from "../../mcp/mcp.service";

const GLOBAL_PREFIX = "/api";
const SCOPES = (process.env.MCP_OAUTH_SCOPES || "ringee:use")
  .split(/[ ,]+/)
  .filter(Boolean);

/**
 * Authenticated MCP endpoint for the ChatGPT App (OAuth, RFC 9728).
 *
 * Unlike the public `McpController` — which trusts the user/organization UUIDs
 * embedded in the URL — this controller has NO ids in the path. It resolves the
 * caller from a verified Clerk bearer token, so each end user only ever reaches
 * their own Ringee data. The connector points at a single stable URL:
 *
 *   GET  /api/mcp/chatgpt/sse        (open the stream)
 *   POST /api/mcp/chatgpt/messages   (JSON-RPC messages)
 *
 * Routes are `@Public()` so the global ClerkAuthGuard is bypassed and we can
 * emit a proper `401 + WWW-Authenticate` OAuth challenge (which the global
 * guard does not), letting ChatGPT discover the auth server and sign the user
 * in. The token itself is still verified here via Clerk's `getAuth`.
 */
@Controller("/mcp/chatgpt")
export class McpChatgptController {
  constructor(
    private readonly mcpService: McpService,
    private readonly userService: UserService,
    private readonly organizationService: OrganizationService,
  ) {}

  // ── OAuth discovery (RFC 9728 protected-resource metadata) ────────────

  @Public()
  @Get(".well-known/oauth-protected-resource")
  oauthProtectedResource() {
    return {
      resource: this.resourceUrl(),
      authorization_servers: this.authorizationServers(),
      scopes_supported: SCOPES,
      bearer_methods_supported: ["header"],
    };
  }

  // ── MCP transport ─────────────────────────────────────────────────────

  @Public()
  @Get("sse")
  async sse(@Req() req: Request, @Res() res: Response) {
    const caller = await this.resolveCaller(req);
    if (!caller) {
      return this.sendUnauthorized(res);
    }
    await this.mcpService.openSseSession(
      caller.ctx,
      `${GLOBAL_PREFIX}/mcp/chatgpt/messages`,
      res,
      { authMethod: "oauth" },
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
    const caller = await this.resolveCaller(req);
    if (!caller) {
      return this.sendUnauthorized(res);
    }
    if (!sessionId) {
      throw new HttpException("Missing sessionId", 400);
    }
    await this.mcpService.handlePostMessage(
      caller.ctx,
      sessionId,
      req,
      res,
      body,
      { authMethod: "oauth" },
      caller.role,
    );
  }

  // ── Auth resolution ───────────────────────────────────────────────────

  /**
   * Resolve the Ringee ownership context — and the caller's role in its
   * organization, for the execution context (DP-201) — from the request's
   * Clerk bearer token. Returns null when the caller is unauthenticated or has
   * no matching Ringee account (the handler then emits the OAuth challenge).
   */
  private async resolveCaller(
    req: Request,
  ): Promise<{ ctx: OwnershipContext; role: string | null } | null> {
    // ChatGPT authenticates with a Clerk OAuth access token; first-party
    // callers (e.g. the dashboard) use a session token. getAuth() defaults to
    // accepting session tokens ONLY, so an OAuth token would always come back
    // unauthenticated and 401 the connector. Accept both token types here.
    const auth = getAuth(req, {
      acceptsToken: ["session_token", "oauth_token"],
    });

    if (!auth.isAuthenticated) {
      return null;
    }

    // After the guard the object is a SignedIn session OR an authenticated
    // OAuth machine object — both expose `userId` (the Clerk user id).
    const user = await this.userService.getCachedByClerkId(auth.userId);
    // A blocked account keeps no product access through any transport
    // (WRK-007), whatever its Clerk token still says.
    if (!user || user.blockedAt) {
      return null;
    }

    // Only session tokens carry an active organization (the user explicitly
    // switched org in their Clerk session). OAuth tokens — what ChatGPT sends —
    // never do, so they'd be pinned to the personal scope forever.
    const orgId = "orgId" in auth ? auth.orgId : null;

    let organizationId: string | null = null;
    let role: string | null = null;
    if (orgId) {
      const org = await this.organizationService.getByClerkId(orgId);
      if (!org) {
        // Token carries an org we don't know — refuse rather than silently
        // falling back to the personal scope.
        return null;
      }
      organizationId = org.id;
      // A session token names the role with the organization, as the
      // dashboard reads it.
      role = "orgRole" in auth ? (auth.orgRole ?? null) : null;
    } else {
      // No org in the token. Honor the workspace the user picked via
      // switch_workspace so OAuth callers can operate inside an organization
      // and switch back to personal at will. Membership is re-validated there.
      ({ organizationId, role } =
        await this.organizationService.getActiveWorkspace(user.id));
    }

    return { ctx: { userId: user.id, organizationId }, role };
  }

  private sendUnauthorized(res: Response): void {
    res.setHeader("WWW-Authenticate", this.wwwAuthenticate());
    res.status(401).json({ error: "Unauthorized" });
  }

  // ── OAuth metadata helpers ────────────────────────────────────────────

  private resourceUrl(): string {
    const base = (apiConfiguration.BACKEND_URL || "").replace(/\/+$/, "");
    return `${base}${GLOBAL_PREFIX}/mcp/chatgpt`;
  }

  private resourceMetadataUrl(): string {
    return `${this.resourceUrl()}/.well-known/oauth-protected-resource`;
  }

  private authorizationServers(): string[] {
    return (process.env.MCP_OAUTH_AUTHORIZATION_SERVERS || "")
      .split(/[ ,]+/)
      .map((s) => s.replace(/\/+$/, ""))
      .filter(Boolean);
  }

  private wwwAuthenticate(): string {
    return `Bearer resource_metadata="${this.resourceMetadataUrl()}", scope="${SCOPES.join(" ")}"`;
  }
}
