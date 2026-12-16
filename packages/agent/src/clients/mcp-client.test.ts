import assert from "node:assert/strict";
import { test } from "node:test";
import { RingeeMcpClient, type RingeeMcpClientOptions } from "./mcp-client.js";

/**
 * DP-204: the CLI and the ChatGPT app read a tool's structured result when
 * the server sends one, and keep parsing the text for servers that do not.
 */
function withClient(
  sdkClient: object,
  options?: Pick<RingeeMcpClientOptions, "detectLegacyRefusals">,
): RingeeMcpClient {
  const client = new RingeeMcpClient({
    url: "http://localhost/api/mcp",
    ...options,
  });
  // The transport wrapper is already connected to this fake.
  (client as unknown as { client: unknown }).client = sdkClient;
  return client;
}

const withResult = (result: unknown) =>
  withClient({ callTool: async () => result });

test("prefers structured content, keeping the raw text", async () => {
  const result = await withResult({
    content: [{ type: "text", text: '{"total": 1}' }],
    structuredContent: { total: 1, fromStructure: true },
  }).callTool("search_contacts", { query: "*" });
  assert.deepEqual(result.data, { total: 1, fromStructure: true });
  assert.equal(result.rawText, '{"total": 1}');
  assert.equal(result.isError, false);
});

test("parses the text when there is no structured content", async () => {
  const result = await withResult({
    content: [{ type: "text", text: '{"ok": false, "error": "No."}' }],
    isError: true,
  }).callTool("remove_from_dnc", {});
  assert.deepEqual(result.data, { ok: false, error: "No." });
  assert.equal(result.isError, true);
});

test("keeps a text that is not JSON as a string", async () => {
  const result = await withResult({
    content: [{ type: "text", text: "plain words" }],
  }).callTool("list_dnc", {});
  assert.equal(result.data, "plain words");
});

test("identifies old Ringee refusals when requested by the caller", async () => {
  const result = {
    content: [
      { type: "text", text: '{"ok":false,"error":"Contact not found"}' },
    ],
  };
  const oldBehavior = await withResult(result).callTool("add_contact_note");
  assert.equal(oldBehavior.isError, false);

  const cli = withClient(
    { callTool: async () => result },
    { detectLegacyRefusals: true },
  );
  const refusal = await cli.callTool("add_contact_note");
  assert.deepEqual(refusal.data, oldBehavior.data);
  assert.equal(refusal.isError, true);
  assert.equal(refusal.legacyRefusal, true);
});

test("tool discovery uses the server's hint from later pages", async () => {
  const visited: Array<string | undefined> = [];
  const tool = { name: "preview", annotations: { readOnlyHint: true } };
  const client = withClient({
    listTools: async ({ cursor }: { cursor?: string }) => {
      visited.push(cursor);
      return cursor === "page-two"
        ? { tools: [tool] }
        : { tools: [], nextCursor: "page-two" };
    },
  });
  assert.deepEqual(await client.findTool("preview"), tool);
  assert.deepEqual(visited, [undefined, "page-two"]);
});

/**
 * A minimal MCP server over SSE. The first `stalled` streams it receives are
 * left waiting forever (no message endpoint); later ones complete the
 * `initialize` handshake. `streams` resolves each stream's open and close.
 */
async function sseServer(stalled: number) {
  const { createServer } = await import("node:http");
  const opened: Array<() => void> = [];
  const closed: Array<() => void> = [];
  const nextOpen = () => new Promise<void>((resolve) => opened.push(resolve));
  const nextClose = () => new Promise<void>((resolve) => closed.push(resolve));
  const streams: Array<{ write: (chunk: string) => void }> = [];
  let served = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const index = served++;
      req.on("close", () => closed.shift()?.());
      if (index < stalled) {
        res.write(": waiting\n\n");
      } else {
        streams[index] = res;
        res.write(`event: endpoint\ndata: /messages?s=${index}\n\n`);
      }
      opened.shift()?.();
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.writeHead(202).end();
      const message = JSON.parse(body) as {
        id?: number;
        method: string;
        params?: { protocolVersion: string };
      };
      if (message.method === "initialize") {
        streams[Number(url.searchParams.get("s"))]?.write(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: "2.0",
            id: message.id,
            result: {
              protocolVersion: message.params?.protocolVersion,
              capabilities: {},
              serverInfo: { name: "test", version: "0" },
            },
          })}\n\n`,
        );
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/api/mcp/chatgpt/sse`,
    nextOpen,
    nextClose,
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test("close() abandons a connection that is still being established", async () => {
  const server = await sseServer(1);
  try {
    const client = new RingeeMcpClient({ url: server.url });
    const opened = server.nextOpen();
    const dropped = server.nextClose();
    const connecting = client.connect();
    await opened; // the server holds the stream
    await client.close();
    await assert.rejects(connecting, /closed before it was established/);
    await dropped; // and the stream in flight was dropped
  } finally {
    await server.stop();
  }
});

test("connects again right after closing a pending connection", async () => {
  const server = await sseServer(1);
  try {
    const client = new RingeeMcpClient({ url: server.url });
    const opened = server.nextOpen();
    const first = client.connect().catch(() => undefined);
    await opened;
    await client.close();
    await client.connect(); // a fresh attempt, not the abandoned one
    await first;
    await client.close();
  } finally {
    await server.stop();
  }
});

test("reports refused requests to a caller-provided fetch", async () => {
  const statuses: number[] = [];
  const client = new RingeeMcpClient({
    url: "http://127.0.0.1:9/api/mcp",
    fetch: async () => {
      statuses.push(401);
      return new Response("{}", { status: 401 });
    },
  });
  await assert.rejects(client.connect());
  assert.ok(statuses.length > 0, "every request goes through the given fetch");
});
