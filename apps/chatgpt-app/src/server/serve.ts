import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { RingeeClient } from "@ringee-io/agent";
import { createRingeeAppServer } from "./mcp-server.js";
import { getRingeeClientForToken } from "./ringee-mcp.js";
import {
  buildProtectedResourceMetadata,
  extractBearer,
  getAuthConfig,
  wwwAuthenticate,
} from "./auth.js";

/**
 * Standalone MCP endpoint for the Ringee ChatGPT App.
 *
 * This is what ChatGPT connects to. The visual components are inlined into the
 * tool result HTML resources, so this server is the only thing you deploy for
 * the app to work. Point a ChatGPT connector / the MCP Inspector at
 * https://<host>/mcp.
 *
 * Requires the agent env (RINGEE_MCP_URL, or RINGEE_BACKEND_URL +
 * RINGEE_USER_ID [+ RINGEE_ORG_ID]). For production, enable OAuth with
 * RINGEE_REQUIRE_AUTH=true (see auth.ts / README).
 *
 * Being retired in favour of the canonical endpoint (`https://api.ringee.io/api/mcp`,
 * MCP-010), which serves the same cards; kept running for existing connectors.
 */
const PORT = Number(process.env.RINGEE_MCP_PORT ?? 4250);
const auth = getAuthConfig();

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/**
 * Non-credentialed CORS for the MCP endpoint and its metadata, so browser
 * clients (the MCP Inspector, web agents) can run discovery. Safe: the only
 * credential is the bearer header, never a cookie.
 */
function allowCors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
  );
  res.setHeader("Access-Control-Max-Age", "600");
}

/** The HTTP status the backend answered when it refused the upstream connect. */
function upstreamStatus(error: unknown): number | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "number" && code >= 400 && code < 600 ? code : null;
}

function text(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(body);
}

/**
 * OpenAI Apps SDK domain-verification token for this MCP origin
 * (`chatgpt.ringee.io`). OpenAI issues a distinct token per verified origin,
 * so this is deliberately NOT the backend's `OPENAI_APPS_CHALLENGE_TOKEN`
 * (which verifies `api.ringee.io`) — reusing that var would serve the wrong
 * token here. Configurable via `OPENAI_APPS_CHALLENGE_TOKEN_CHATGPT`; the
 * fallback is the value OpenAI issued for chatgpt.ringee.io.
 */
const OPENAI_APPS_CHALLENGE_TOKEN =
  process.env.OPENAI_APPS_CHALLENGE_TOKEN_CHATGPT ?? "";

/** Largest request body accepted; an MCP call is a few kilobytes. */
const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Most JSON-RPC messages one request may batch. The SDK's response bookkeeping
 * is quadratic in a batch's size, so a large batch of cheap pings would stall
 * every other request on this process.
 */
const MAX_BATCH_MESSAGES = 10;

class RequestTooLarge extends Error {}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new RequestTooLarge();
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

const httpServer = createServer(async (req, res) => {
  const url = req.url ?? "/";
  const path = url.split("?")[0] ?? "/";
  const isMcp = path === "/mcp" || path.startsWith("/mcp/");
  const isResourceMetadata = path.startsWith(
    "/.well-known/oauth-protected-resource",
  );

  if (isMcp || isResourceMetadata) allowCors(res);
  // A preflight carries no credentials; answer it before authentication.
  if (req.method === "OPTIONS" && (isMcp || isResourceMetadata)) {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "GET" && url === "/health") {
    return json(res, 200, { ok: true, service: "ringee-chatgpt-app-mcp" });
  }

  // OpenAI Apps SDK domain verification: serve the issued token verbatim at the
  // origin root, e.g. GET https://chatgpt.ringee.io/.well-known/openai-apps-challenge
  if (
    req.method === "GET" &&
    url.split("?")[0] === "/.well-known/openai-apps-challenge"
  ) {
    return text(res, 200, OPENAI_APPS_CHALLENGE_TOKEN);
  }

  // RFC 9728 — protected resource metadata, at the path-suffixed location the
  // challenge names and at the root (always exposed when auth is on).
  if (req.method === "GET" && isResourceMetadata) {
    if (!auth.enabled) return json(res, 404, { error: "Auth not enabled" });
    return json(res, 200, buildProtectedResourceMetadata(auth));
  }

  if (isMcp) {
    // Per-request Ringee client. Stays undefined in dev (auth off), where
    // createRingeeAppServer falls back to the env-configured singleton.
    let ringeeClient: RingeeClient | undefined;

    // Enforce OAuth when enabled. The backend is the only verifier (MCP-010):
    // open its OAuth route with the caller's token BEFORE answering anything,
    // so a refused token is a real 401 — on `initialize` too — and ChatGPT
    // refreshes or re-authorizes instead of seeing tool errors.
    if (auth.enabled) {
      const token = extractBearer(req);
      if (!token) {
        res.setHeader("WWW-Authenticate", wwwAuthenticate(auth));
        return json(res, 401, { error: "Unauthorized" });
      }
      // The first refused upstream request's status: the SDK keeps it on a
      // refused stream (`code`) but not on a refused `initialize` POST.
      let refusedWith: number | null = null;
      const upstream = getRingeeClientForToken(token, (status) => {
        refusedWith ??= status;
      });
      // Close the per-request upstream connection however this request ends —
      // including a client that hangs up while it is still connecting, which
      // abandons the connection in flight (the env singleton, used only with
      // auth off, is never closed here).
      let requestClosed = false;
      res.on("close", () => {
        requestClosed = true;
        void upstream.close().catch(() => undefined);
      });
      try {
        await upstream.connect();
      } catch (err) {
        void upstream.close().catch(() => undefined);
        // The client left and the connection was abandoned: nobody to answer.
        if (requestClosed) return;
        const status = upstreamStatus(err) ?? refusedWith;
        if (status === 401) {
          res.setHeader(
            "WWW-Authenticate",
            wwwAuthenticate(auth, {
              description: "The access token is invalid or expired.",
            }),
          );
          return json(res, 401, { error: "invalid_token" });
        }
        if (status === 403) {
          return json(res, 403, {
            error: "forbidden",
            error_description:
              "This Ringee account cannot connect right now. Check it in the Ringee dashboard.",
          });
        }
        // 503: Ringee could not ask its authorization server — the token may
        // be fine, so the client keeps it and retries.
        return json(res, status === 503 ? 503 : 502, {
          error: "upstream_unavailable",
          error_description: "Ringee could not be reached. Try again shortly.",
        });
      }
      if (requestClosed) {
        // Connected after the client left: nobody will use this connection.
        void upstream.close().catch(() => undefined);
        return;
      }
      ringeeClient = upstream;
    }

    try {
      let body: unknown;
      try {
        body = await readBody(req);
      } catch (err) {
        if (err instanceof RequestTooLarge)
          return json(res, 413, { error: "Request body too large" });
        throw err;
      }
      if (Array.isArray(body) && body.length > MAX_BATCH_MESSAGES) {
        return json(res, 400, {
          error: `A batch may carry at most ${MAX_BATCH_MESSAGES} messages`,
        });
      }
      const server = createRingeeAppServer(ringeeClient);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined, // stateless
      });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal error";
      if (!res.headersSent) json(res, 500, { error: message });
      else res.end();
    }
    return;
  }

  json(res, 404, { error: "Not found. Use POST /mcp." });
});

// Without OAuth every request runs as the operator's own env-configured
// account, so that mode answers this machine only — never the network.
const HOST = auth.enabled ? undefined : "127.0.0.1";
if (!auth.enabled && process.env.NODE_ENV === "production") {
  process.stderr.write(
    "RINGEE_REQUIRE_AUTH is not true: serving on 127.0.0.1 only. Set it (and RINGEE_OAUTH_ISSUER) to accept ChatGPT's connections.\n",
  );
}

// Behind the same ALB as the API (idle timeout 120 s): Node's default 5 s
// keep-alive lets the ALB reuse a connection Node is closing, which surfaces as
// an intermittent 502. Outlive the ALB; headers must outlast keep-alive.
httpServer.keepAliveTimeout = 125_000;
httpServer.headersTimeout = 126_000;

httpServer.listen(PORT, HOST, () => {
  process.stdout.write(
    `Ringee ChatGPT App MCP on http://localhost:${PORT}/mcp` +
      (auth.enabled ? " (OAuth required)" : " (no auth — dev, local only)") +
      "\n",
  );
});
