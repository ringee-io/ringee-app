import { Controller, Get, Res } from "@nestjs/common";
import { Public } from "@ringee/platform";
import type { Response } from "express";
import { McpOAuthMetadata } from "../../mcp/mcp-oauth.metadata";

/**
 * Origin-root `/.well-known` endpoints.
 *
 * These are intentionally served *outside* the global `/api` prefix (see the
 * `exclude` list in `main.ts`) because verification crawlers and OAuth clients
 * fetch them at the bare hostname root, e.g. `https://api.ringee.io/.well-known/...`.
 */
@Controller()
export class WellKnownController {
  constructor(private readonly mcpOAuth: McpOAuthMetadata) {}

  /**
   * OpenAI Apps SDK domain-verification challenge.
   *
   * OpenAI's developer portal asks us to expose a fixed token at this path so
   * it can confirm we control the MCP hostname. The response is the raw token
   * as `text/plain`. The token is configurable via the
   * `OPENAI_APPS_CHALLENGE_TOKEN` env var; the fallback is the value OpenAI
   * issued for api.ringee.io.
   */
  @Public()
  @Get(".well-known/openai-apps-challenge")
  openaiAppsChallenge(@Res() res: Response): void {
    const token = process.env.OPENAI_APPS_CHALLENGE_TOKEN;

    res.type("text/plain").send(token);
  }

  /**
   * Protected-resource metadata of the MCP endpoint (RFC 9728, MCP-010): where
   * an OAuth client learns which authorization server to sign the person in
   * with. Public by nature — it holds no secret — and named by the endpoint's
   * 401 challenge. Served at the path-suffixed location (RFC 9728 §3.1) and,
   * for clients that only try the origin root, at the root as well.
   */
  @Public()
  @Get(".well-known/oauth-protected-resource/api/mcp")
  mcpProtectedResource() {
    return this.mcpOAuth.document(this.mcpOAuth.resource);
  }

  @Public()
  @Get(".well-known/oauth-protected-resource/api/mcp/directory")
  mcpDirectoryProtectedResource() {
    return this.mcpOAuth.document(this.mcpOAuth.directoryResource);
  }

  @Public()
  @Get(".well-known/oauth-protected-resource")
  rootProtectedResource() {
    return this.mcpOAuth.document(this.mcpOAuth.resource);
  }
}
