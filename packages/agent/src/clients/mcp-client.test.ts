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
