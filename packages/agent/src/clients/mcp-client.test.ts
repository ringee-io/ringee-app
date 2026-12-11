import assert from "node:assert/strict";
import { test } from "node:test";
import { RingeeMcpClient } from "./mcp-client.js";

/**
 * DP-204: the CLI and the ChatGPT app read a tool's structured result when
 * the server sends one, and keep parsing the text for servers that do not.
 */
function withResult(result: unknown): RingeeMcpClient {
  const client = new RingeeMcpClient({ url: "http://localhost/api/mcp" });
  // Already connected: callTool goes straight to this fake.
  (client as unknown as { client: unknown }).client = {
    callTool: async () => result,
  };
  return client;
}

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
