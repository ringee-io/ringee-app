import type { NextFunction, Request, Response } from "express";

/**
 * Non-credentialed CORS for the canonical MCP endpoint and its OAuth metadata
 * (MCP-010), so browser-based MCP clients (the MCP Inspector, web agents) can
 * run discovery and call it.
 *
 * Safe because nothing on these paths reads a cookie: the endpoint takes only
 * an `Authorization` / `X-Ringee-Api-Key` credential, and the metadata is
 * public. A browser never sends credentials with a wildcard origin, and the
 * keyed connector URLs (`/api/mcp/k/…`) are deliberately left out.
 *
 * Registered BEFORE the global credentialed CORS so it owns these preflights.
 */
const MCP_PATHS = new Set([
  "/api/mcp",
  "/api/mcp/",
  "/api/mcp/directory",
  "/api/mcp/directory/",
]);
const METADATA_PREFIX = "/.well-known/oauth-protected-resource";
const ALLOWED_METHODS = "GET, POST, DELETE, OPTIONS";
const ALLOWED_HEADERS =
  "Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID, X-Ringee-Api-Key";
const EXPOSED_HEADERS =
  "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version";
const MAX_AGE_SECONDS = "600";

export function mcpCors(req: Request, res: Response, next: NextFunction): void {
  if (!MCP_PATHS.has(req.path) && !req.path.startsWith(METADATA_PREFIX)) {
    next();
    return;
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Expose-Headers", EXPOSED_HEADERS);

  if (req.method === "OPTIONS") {
    // A preflight carries no credential; approve the mechanics only. The real
    // request is still authenticated by `McpAuthGuard`.
    res.setHeader("Access-Control-Allow-Methods", ALLOWED_METHODS);
    res.setHeader("Access-Control-Allow-Headers", ALLOWED_HEADERS);
    res.setHeader("Access-Control-Max-Age", MAX_AGE_SECONDS);
    res.status(204).end();
    return;
  }

  next();
}
