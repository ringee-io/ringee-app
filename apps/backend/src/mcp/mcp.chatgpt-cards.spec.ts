/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mcpToolEntries } from "../../test/contracts/mcp-harness";
import {
  CHATGPT_APP_CARD_TOOLS,
  CHATGPT_APP_MODEL_GATED_TOOLS,
  getMcpTool,
} from "../generated/agent-contracts/operations";
import { WIDGET_SOURCES_SHA256 } from "../generated/chatgpt-widgets";
import { McpFunc } from "./mcp.func";
import { chatgptCardHtml, chatgptCardTool } from "./mcp.chatgpt-cards";
import { McpSettings } from "./mcp.settings";
import { McpToolsRepository } from "./mcp.tools.repository";

const APP_ROOT = resolve(__dirname, "../../../chatgpt-app");
/** Keep in step with WIDGET_SOURCES in apps/chatgpt-app/scripts/sync-backend-widgets.mjs. */
const WIDGET_SOURCES = [
  "widgets",
  "src/components",
  "src/lib",
  "src/app/globals.css",
  "scripts/build-widgets.mjs",
  "package.json",
  "postcss.config.mjs",
  "tsconfig.json",
];

function listFiles(path: string): string[] {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return [path];
  return readdirSync(path)
    .filter((name) => !name.startsWith("."))
    .flatMap((name) => listFiles(join(path, name)));
}

function widgetSourcesDigest(): string {
  const hash = createHash("sha256");
  const files = WIDGET_SOURCES.flatMap((source) =>
    listFiles(join(APP_ROOT, source)),
  )
    .map((file) => relative(APP_ROOT, file).split(sep).join("/"))
    .sort();
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(join(APP_ROOT, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

async function connect() {
  const func = Object.create(McpFunc.prototype) as McpFunc;
  for (const entry of mcpToolEntries()) {
    Object.defineProperty(func, entry.func, {
      value: async () => [{ type: "text", text: JSON.stringify({ ok: true }) }],
    });
  }
  const server = McpSettings.build(
    { userId: "user-1", organizationId: null },
    func,
    new McpToolsRepository(func),
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "openai-mcp", version: "1.0.0" });
  await client.connect(clientSide);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe("ChatGPT cards on the canonical MCP endpoint (MCP-010)", () => {
  it("serves the card bundle built from the current card sources", () => {
    assert.equal(
      WIDGET_SOURCES_SHA256,
      widgetSourcesDigest(),
      "The backend's copy of the ChatGPT card bundle is stale. Run: pnpm widgets:sync",
    );
  });

  it("decorates exactly the ChatGPT app's card tools, as the app does", () => {
    for (const name of CHATGPT_APP_CARD_TOOLS) {
      const card = chatgptCardTool(name);
      assert.ok(card, `${name} has no card metadata`);
      const component = getMcpTool(name)?.operation.ui?.component;
      assert.equal(
        card.toolMeta["openai/outputTemplate"],
        component ? `ui://ringee/${component}` : undefined,
      );
      assert.equal(
        card.toolMeta["openai/widgetAccessible"],
        CHATGPT_APP_MODEL_GATED_TOOLS.includes(name) ? undefined : true,
      );
      assert.match(
        String(card.toolMeta["openai/toolInvocation/invoking"]),
        /…$/,
      );
    }
    assert.equal(chatgptCardTool("start_ai_voice_agent_call"), null);
  });

  it("publishes the metadata and templates over MCP, and nothing else changes", async () => {
    const { client, close } = await connect();
    try {
      const { tools } = await client.listTools();
      const byName = new Map(tools.map((tool) => [tool.name, tool]));
      const search = byName.get("search_contacts");
      assert.equal(
        search?._meta?.["openai/outputTemplate"],
        "ui://ringee/ContactListCard",
      );
      assert.equal(
        byName.get("reveal_lead")?._meta?.["openai/widgetAccessible"],
        undefined,
      );
      assert.equal(byName.get("get_call_analytics")?._meta, undefined);

      const { resources } = await client.listResources();
      assert.ok(resources.length > 0);
      for (const resource of resources) {
        assert.match(resource.uri, /^ui:\/\/ringee\/[A-Za-z]+$/);
        assert.equal(resource.mimeType, "text/html;profile=mcp-app");
      }

      const template = await client.readResource({
        uri: "ui://ringee/ContactListCard",
      });
      const text = (template.contents[0] as { text: string }).text;
      assert.match(text, /data-component="ContactListCard"/);
      assert.match(text, /<script type="module">/);
      assert.ok(text.length > 100_000, "the bundle is inlined");

      const card = await client.callTool({
        name: "search_contacts",
        arguments: { query: "*" },
      });
      assert.equal(
        card._meta?.["openai/outputTemplate"],
        "ui://ringee/ContactListCard",
      );
      assert.deepEqual(card.structuredContent, { ok: true });

      const plain = await client.callTool({
        name: "get_call_analytics",
        arguments: {},
      });
      assert.equal(plain._meta, undefined);
    } finally {
      await close();
    }
  });

  it("only builds pages for catalog component names", () => {
    assert.throws(() => chatgptCardHtml('x" onload="alert(1)'));
    assert.match(
      chatgptCardHtml("ContactCard"),
      /data-component="ContactCard"/,
    );
  });
});
