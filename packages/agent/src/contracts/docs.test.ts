import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MCP_TOOLS, OPERATIONS } from "../operations/index.js";
import {
  OPENAPI_PATH,
  renderDocs,
  renderMcpReference,
  renderOpenApi,
  replaceGenerated,
} from "./docs.js";

/**
 * DP-206. Documentation generated from the operation catalog is committed;
 * this fails while any of it is stale, so a change to an operation always
 * shows up as a reviewed documentation diff.
 */
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path: string) => readFileSync(join(repoRoot, path), "utf8");

test("the generated documentation is fresh", () => {
  const stale = [...renderDocs(repoRoot)]
    .filter(([path, content]) => read(path) !== content)
    .map(([path]) => path);
  assert.deepEqual(stale, [], "Run `pnpm docs:generate` and commit the result");
});

test("a generated block is replaced, and a missing one is refused", () => {
  const doc = "a\n<!-- BEGIN GENERATED x -->\nold\n<!-- END GENERATED x -->\nb";
  assert.equal(
    replaceGenerated(doc, "x", "new"),
    "a\n<!-- BEGIN GENERATED x -->\n\nnew\n\n<!-- END GENERATED x -->\nb",
  );
  assert.throws(() => replaceGenerated(doc, "y", "new"), /generated block/);
});

const contract = JSON.parse(
  read("apps/backend/test/contracts/public-api.contract.json"),
) as Parameters<typeof renderOpenApi>[0] & {
  shapes: Record<string, Record<string, string> | string>;
  routes: Array<{
    method: string;
    path: string;
    status: number[];
    response?: string;
  }>;
};
const openApi = renderOpenApi(contract) as {
  openapi: string;
  paths: Record<string, Record<string, Record<string, unknown>>>;
  components: { schemas: Record<string, { required?: string[] }> };
};

test("OpenAPI 3.1 documents every route of the consumer contract", () => {
  assert.equal(openApi.openapi, "3.1.0");
  for (const route of contract.routes) {
    const path = route.path.replace(/:(\w+)/g, "{$1}");
    const operation = openApi.paths[path]?.[route.method.toLowerCase()];
    assert.ok(operation, `${route.method} ${route.path}`);
    const responses = operation.responses as Record<string, unknown>;
    assert.deepEqual(
      Object.keys(responses).map(Number).sort(),
      [...route.status].sort(),
      `${route.method} ${route.path} statuses`,
    );
  }
  const ids = Object.values(openApi.paths).flatMap((methods) =>
    Object.values(methods).map((operation) => operation.operationId),
  );
  assert.equal(new Set(ids).size, ids.length, "operationIds are unique");
});

test("each response schema requires exactly the contract's required fields", () => {
  for (const [name, fields] of Object.entries(contract.shapes)) {
    if (name === "$comment" || typeof fields === "string") continue;
    const required = Object.keys(fields).filter((f) => !f.endsWith("?"));
    assert.deepEqual(
      [...(openApi.components.schemas[name]?.required ?? [])].sort(),
      required.sort(),
      name,
    );
  }
});

test("refusals are JSON errors; a download keeps its media type on success only", () => {
  const responses = (path: string, method: string) =>
    openApi.paths[path]![method]!.responses as Record<
      string,
      { content?: Record<string, { schema?: unknown }> }
    >;
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const recording = responses("/v1/calls/{callId}/recording", "get");
  assert.deepEqual(recording["200"]?.content, { "audio/mpeg": {} });
  assert.deepEqual(recording["404"]?.content, {
    "application/json": { schema: ref("Error") },
  });
  // A 400 comes from a service or from the validation pipe; a 422 never has `fields`.
  assert.deepEqual(
    responses("/v1/contacts", "post")["400"]?.content?.["application/json"]
      ?.schema,
    { anyOf: [ref("Error"), ref("ValidationError")] },
  );
  assert.deepEqual(
    responses("/integrations/custom/click-to-call", "post")["422"]?.content?.[
      "application/json"
    ]?.schema,
    ref("Error"),
  );
});

test("every public route of the catalog is in the generated document", () => {
  const generated = JSON.parse(read(OPENAPI_PATH)) as typeof openApi;
  for (const operation of OPERATIONS) {
    const binding = operation.interfaces.public;
    if (binding.status !== "available") continue;
    for (const route of binding.routes) {
      const path = route.path.replace(/:(\w+)/g, "{$1}");
      assert.equal(
        generated.paths[path]?.[route.method.toLowerCase()]?.[
          "x-ringee-operation"
        ],
        operation.id,
        `${route.method} ${route.path}`,
      );
    }
  }
});

test("the MCP reference documents every tool", () => {
  const reference = renderMcpReference();
  for (const { tool } of MCP_TOOLS) {
    assert.ok(reference.includes(`## ${tool.name}\n`), tool.name);
  }
});
