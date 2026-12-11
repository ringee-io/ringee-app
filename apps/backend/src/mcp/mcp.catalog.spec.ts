/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { OUTBOUND_EVENT_NAME_TO_ENUM } from "@ringee/platform";
import * as services from "@ringee/services";
import {
  MCP_TOOLS,
  OPERATIONS,
  getMcpTool,
  type Operation,
} from "../generated/agent-contracts/operations";
import { mcpToolEntries } from "../../test/contracts/mcp-harness";
import { catalogTool } from "./mcp.tools";

/**
 * DP-202 / DP-203: the operation catalog in packages/agent is the one source
 * of what the MCP server registers, and every name it uses must exist. The
 * server compiles a generated copy of it (src/generated/agent-contracts); the
 * agent package's tests keep that copy fresh.
 */
const registered = mcpToolEntries();

describe("MCP tools come from the operation catalog (DP-203)", () => {
  it("registers every catalog tool exactly once", () => {
    const names = registered.map((entry) => entry.data.toolName).sort();
    assert.deepEqual(
      names,
      MCP_TOOLS.map(({ tool }) => tool.name).sort(),
      "Each catalog tool needs one @McpTool(catalogTool(name)) handler, and nothing else may be registered",
    );
  });

  it("takes every name, description, schema and hint from its catalog entry", () => {
    const handWritten = registered
      .filter(
        (entry) =>
          JSON.stringify(entry.data) !==
            JSON.stringify(catalogTool(entry.data.toolName)) ||
          entry.data.zod !== getMcpTool(entry.data.toolName)?.tool.input,
      )
      .map((entry) => entry.data.toolName);
    assert.deepEqual(
      handWritten,
      [],
      "Write @McpTool(catalogTool(name)) and change the tool in packages/agent/src/operations",
    );
  });

  it("refuses a tool the catalog does not know (negative check)", () => {
    assert.throws(
      () => catalogTool("start_call"),
      /not in the operation catalog/,
    );
  });
});

/** `Class.method` → whether an exported service class has that method. */
function serviceMethodExists(reference: string): boolean {
  const [className, method] = reference.split(".");
  const cls = (services as Record<string, unknown>)[className ?? ""];
  if (typeof cls !== "function" || !method) return false;
  return (
    typeof (cls.prototype as Record<string, unknown>)[method] === "function"
  );
}

describe("the catalog names things that exist (DP-202)", () => {
  it("names an existing method of an exported service for each operation that has one", () => {
    const missing = OPERATIONS.filter(
      (operation) =>
        operation.service && !serviceMethodExists(operation.service),
    ).map((operation) => `${operation.id}: ${operation.service}`);
    assert.deepEqual(missing, []);
  });

  it("notices a service method that does not exist (negative check)", () => {
    assert.equal(serviceMethodExists("ContactService.listContacts"), true);
    assert.equal(serviceMethodExists("ContactService.noSuchMethod"), false);
    assert.equal(serviceMethodExists("NoSuchService.list"), false);
  });

  it("lists only outbound events the event spec declares", () => {
    const unknown = OPERATIONS.flatMap((operation) =>
      (operation.emits ?? [])
        .filter((event) => !(event in OUTBOUND_EVENT_NAME_TO_ENUM))
        .map((event) => `${operation.id}: ${event}`),
    );
    assert.deepEqual(unknown, []);
  });

  it("declares each public route of the consumer contract once, with the router's path", () => {
    const fixture = JSON.parse(
      readFileSync(
        resolve(__dirname, "../../test/contracts/public-api.contract.json"),
        "utf8",
      ),
    ) as { routes: Array<{ method: string; path: string }> };
    const contract = fixture.routes.map((r) => `${r.method} ${r.path}`).sort();
    const declared = OPERATIONS.flatMap((operation: Operation) => {
      const binding = operation.interfaces.public;
      return binding.status === "available"
        ? binding.routes.map((r) => `${r.method} ${r.path}`)
        : [];
    }).sort();
    assert.deepEqual(declared, contract);
  });
});
