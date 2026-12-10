/// <reference types="node" />
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  compareMcpContracts,
  formatDifferences,
  type ContractDifference,
  type JsonSchema,
  type McpContractSnapshot,
} from "../../test/contracts/json-schema-compat";
import {
  readMcpContract,
  startStubMcpServer,
  type StubMcpServer,
} from "../../test/contracts/mcp-harness";

/**
 * DP-003: the MCP tools are a published contract (COMPATIBILITY.md §4.2).
 * Claude, ChatGPT, the CLI on users' machines and other MCP hosts cache
 * `tools/list`, so the baseline records exactly what they receive — names,
 * descriptions, hints, input JSON Schemas and the server instructions — and
 * this suite refuses any difference that is not recorded in it.
 *
 * - A breaking difference (a tool or parameter gone, a constraint tightened, a
 *   hint moved in the unsafe direction) fails and cannot be recorded without
 *   `ALLOW_BREAKING_CONTRACT_CHANGE=1` — which needs its own reviewed PR, and
 *   is never acceptable for a published tool without a new tool name.
 * - Any other difference fails until it is recorded, so every change to what
 *   assistants read shows up as a reviewed diff of the baseline:
 *   `UPDATE_CONTRACTS=1 pnpm --filter ./apps/backend run test:contracts`.
 */
const BASELINE = resolve(
  __dirname,
  "../../test/contracts/mcp-tools.baseline.json",
);
const UPDATE = process.env.UPDATE_CONTRACTS === "1";
const ALLOW_BREAKING = process.env.ALLOW_BREAKING_CONTRACT_CHANGE === "1";

let mcp: StubMcpServer;
let live: McpContractSnapshot;

before(async () => {
  mcp = await startStubMcpServer();
  live = await readMcpContract(mcp.client);
});
after(async () => {
  await mcp.close();
});

describe("MCP contract baseline (DP-003)", () => {
  it("publishes exactly the recorded tools, schemas, hints and instructions", () => {
    const baseline: McpContractSnapshot = existsSync(BASELINE)
      ? JSON.parse(readFileSync(BASELINE, "utf8"))
      : { server: { name: "", version: "", instructions: "" }, tools: [] };
    const differences = compareMcpContracts(baseline, live);
    const breaking = differences.filter((d) => d.severity === "breaking");

    if (UPDATE) {
      if (breaking.length > 0 && !ALLOW_BREAKING) {
        assert.fail(
          `Refusing to record a breaking change to the MCP contract:\n${formatDifferences(breaking)}\n` +
            "Published tools keep their names, parameters and constraints. Add a new tool or an optional parameter instead.",
        );
      }
      writeFileSync(BASELINE, `${JSON.stringify(live, null, 2)}\n`);
      return;
    }
    if (breaking.length > 0) {
      assert.fail(
        `Breaking change to the published MCP contract (docs/developer-platform/COMPATIBILITY.md §1):\n${formatDifferences(differences)}\n` +
          "Installed CLIs and MCP clients that cached tools/list would break. Add a new tool or an optional parameter instead.",
      );
    }
    if (differences.length > 0) {
      assert.fail(
        `The MCP contract changed and the change is not recorded:\n${formatDifferences(differences)}\n` +
          "If it is intended, record it for review: UPDATE_CONTRACTS=1 pnpm --filter ./apps/backend run test:contracts",
      );
    }
  });

  it("gives every tool the trust hints OpenAI's Apps SDK requires", () => {
    const missing = live.tools.flatMap((tool) =>
      ["readOnlyHint", "destructiveHint", "openWorldHint"]
        .filter((hint) => typeof tool.annotations[hint] !== "boolean")
        .map((hint) => `${tool.name}.${hint}`),
    );
    assert.deepEqual(missing, []);
  });
});

describe("the additive-only checker (negative checks)", () => {
  const property = (
    snapshot: McpContractSnapshot,
    tool: string,
    name: string,
  ): JsonSchema => {
    const found = snapshot.tools.find((t) => t.name === tool);
    const schema = (
      found?.inputSchema.properties as Record<string, JsonSchema> | undefined
    )?.[name];
    assert.ok(schema, `${tool}.${name} is needed by this check`);
    return schema;
  };
  const severities = (differences: ContractDifference[]) => [
    ...new Set(differences.map((d) => d.severity)),
  ];
  const mutate = (change: (copy: McpContractSnapshot) => void) => {
    const copy = structuredClone(live);
    change(copy);
    return compareMcpContracts(live, copy);
  };

  const breakingCases: Array<[string, (c: McpContractSnapshot) => void]> = [
    [
      "a removed tool",
      (c) => {
        c.tools = c.tools.filter((t) => t.name !== "search_contacts");
      },
    ],
    [
      "a removed parameter",
      (c) => {
        const tool = c.tools.find((t) => t.name === "search_contacts")!;
        delete (tool.inputSchema.properties as Record<string, unknown>).limit;
      },
    ],
    [
      "an optional parameter made required",
      (c) => {
        const tool = c.tools.find((t) => t.name === "search_contacts")!;
        tool.inputSchema.required = [
          ...((tool.inputSchema.required as string[]) ?? []),
          "limit",
        ];
      },
    ],
    [
      "a new required parameter",
      (c) => {
        const tool = c.tools.find((t) => t.name === "search_contacts")!;
        (tool.inputSchema.properties as Record<string, unknown>).tenant = {
          type: "string",
        };
        tool.inputSchema.required = [
          ...((tool.inputSchema.required as string[]) ?? []),
          "tenant",
        ];
      },
    ],
    [
      "a lower maximum",
      (c) => {
        property(c, "search_contacts", "limit").maximum = 20;
      },
    ],
    [
      "a higher minimum",
      (c) => {
        property(c, "search_contacts", "query").minLength = 3;
      },
    ],
    [
      "a narrower type",
      (c) => {
        property(c, "search_contacts", "page").type = "string";
      },
    ],
    [
      "a new pattern",
      (c) => {
        property(c, "search_contacts", "query").pattern = "^[a-z]+$";
      },
    ],
    [
      "an enumeration value withdrawn",
      (c) => {
        const outcome = property(c, "log_call_outcome", "outcome");
        assert.ok(Array.isArray(outcome.enum), "outcome must be an enum");
        outcome.enum = (outcome.enum as string[]).filter((v) => v !== "sale");
      },
    ],
    [
      "a read-only tool that now writes",
      (c) => {
        c.tools.find((t) => t.name === "search_contacts")!.annotations = {
          ...c.tools.find((t) => t.name === "search_contacts")!.annotations,
          readOnlyHint: false,
        };
      },
    ],
    [
      "a tool that now says it is destructive",
      (c) => {
        const tool = c.tools.find((t) => t.name === "create_contact")!;
        assert.equal(tool.annotations.destructiveHint, false);
        tool.annotations = { ...tool.annotations, destructiveHint: true };
      },
    ],
  ];
  for (const [name, change] of breakingCases) {
    it(`calls ${name} breaking`, () => {
      assert.ok(severities(mutate(change)).includes("breaking"));
    });
  }

  const safeCases: Array<[string, (c: McpContractSnapshot) => void, string]> = [
    [
      "a new tool",
      (c) => {
        c.tools.push({
          name: "list_tags",
          description: "List tags.",
          annotations: { readOnlyHint: true },
          inputSchema: { type: "object", properties: {} },
        });
      },
      "additive",
    ],
    [
      "a new optional parameter",
      (c) => {
        const tool = c.tools.find((t) => t.name === "search_contacts")!;
        (tool.inputSchema.properties as Record<string, unknown>).tagId = {
          type: "string",
        };
      },
      "additive",
    ],
    [
      "a higher maximum",
      (c) => {
        property(c, "search_contacts", "limit").maximum = 100;
      },
      "additive",
    ],
    [
      "a new enumeration value",
      (c) => {
        const outcome = property(c, "log_call_outcome", "outcome");
        outcome.enum = [...(outcome.enum as string[]), "demo_held"];
      },
      "additive",
    ],
    [
      "a reworded description",
      (c) => {
        c.tools.find((t) => t.name === "search_contacts")!.description +=
          " Reworded.";
      },
      "changed",
    ],
    [
      "reworded server instructions",
      (c) => {
        c.server.instructions += "\n23. A new guideline.";
      },
      "changed",
    ],
  ];
  for (const [name, change, expected] of safeCases) {
    it(`calls ${name} ${expected}, never breaking`, () => {
      assert.deepEqual(severities(mutate(change)), [expected]);
    });
  }
});
