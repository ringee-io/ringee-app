/// <reference types="node" />
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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

/** CI supplies a commit SHA, never a shell command or an artifact from the PR. */
function targetBranchBaseline(): McpContractSnapshot | undefined {
  const ref = process.env.MCP_CONTRACT_BASE_REF;
  if (!ref) return undefined;
  assert.match(
    ref,
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i,
    "MCP_CONTRACT_BASE_REF must be a commit SHA",
  );
  if (/^0+$/.test(ref)) return undefined;
  const cwd = resolve(__dirname, "../../../..");
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  git("cat-file", "-e", `${ref}^{commit}`);
  const path = "apps/backend/test/contracts/mcp-tools.baseline.json";
  // The first contract-gate PR has no target snapshot to compare with.
  if (!git("ls-tree", "--name-only", ref, "--", path).trim()) return undefined;
  return JSON.parse(git("show", `${ref}:${path}`)) as McpContractSnapshot;
}

function breakingChanges(
  baseline: McpContractSnapshot,
  candidate: McpContractSnapshot,
) {
  return compareMcpContracts(baseline, candidate).filter(
    (difference) => difference.severity === "breaking",
  );
}

/** Every `description` inside an input schema, however deep. */
function parameterDescriptions(schema: unknown): string[] {
  if (!schema || typeof schema !== "object") return [];
  return Object.entries(schema).flatMap(([key, value]) =>
    key === "description" && typeof value === "string"
      ? [value]
      : parameterDescriptions(value),
  );
}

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
  it("keeps compatibility with the target branch independently of the PR snapshot", (t) => {
    const target = targetBranchBaseline();
    if (!target) {
      t.diagnostic(
        "No target-branch snapshot: local checks use the recorded copy; a first snapshot bootstraps the CI gate.",
      );
      return;
    }
    assert.deepEqual(
      breakingChanges(target, live),
      [],
      `Breaking change against the target branch:\n${formatDifferences(compareMcpContracts(target, live))}`,
    );
  });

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

  it("gives every tool the title Anthropic's connector directory requires", () => {
    const untitled = live.tools
      .filter((tool) => !String(tool.annotations.title ?? "").trim())
      .map((tool) => tool.name);
    assert.deepEqual(untitled, []);
  });

  it("describes tools without instructing the model, as Ringee declares to that directory", () => {
    const tools = live.tools.map((tool) => tool.name).join("|");
    const instructions = [
      /\b(?:always|never|do not|don't) (?:auto-confirm|call|confirm|fetch|pass|read|retry|run|use)\b/i,
      /\b(?:confirm with|back to) the (?:human|user)\b/i,
      new RegExp(
        `\\b(?:fetch|pass|poll|resolve|run|see|use)\\b[^.]*\\b(?:${tools})\\b`,
        "i",
      ),
      new RegExp(`\\bcall (?:${tools})\\b`, "i"),
    ];
    const instructing = live.tools.flatMap((tool) =>
      [tool.description, ...parameterDescriptions(tool.inputSchema)]
        .filter((text) => instructions.some((pattern) => pattern.test(text)))
        .map((text) => `${tool.name}: ${text}`),
    );
    assert.deepEqual(instructing, []);
  });
});

describe("the additive-only checker (negative checks)", () => {
  // These mutations test the comparator, not whichever tools happen to ship
  // today. Keep list_tags and search_contacts.tagId absent from this fixture.
  const fixed: McpContractSnapshot = {
    server: {
      name: "Comparator fixture",
      version: "1",
      instructions: "Fixed instructions",
    },
    tools: [
      {
        name: "search_contacts",
        description: "Search contacts",
        annotations: { readOnlyHint: true, destructiveHint: false },
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            query: { type: "string", minLength: 1 },
            page: { type: "integer", minimum: 1 },
            limit: { type: "integer", minimum: 1, maximum: 50 },
          },
        },
      },
      {
        name: "log_call_outcome",
        description: "Log outcome",
        annotations: { readOnlyHint: false, destructiveHint: false },
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            outcome: { type: "string", enum: ["sale", "interested"] },
          },
        },
      },
      {
        name: "create_contact",
        description: "Create contact",
        annotations: { readOnlyHint: false, destructiveHint: false },
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {},
        },
      },
    ],
  };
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
    const copy = structuredClone(fixed);
    change(copy);
    return compareMcpContracts(fixed, copy);
  };

  it("a regenerated PR snapshot cannot hide a narrowing from the target baseline", () => {
    const candidate = structuredClone(fixed);
    property(candidate, "search_contacts", "limit").maximum = 20;
    const recordedInPr = structuredClone(candidate);
    assert.deepEqual(
      compareMcpContracts(recordedInPr, candidate),
      [],
      "the PR snapshot is fresh",
    );
    assert.ok(
      breakingChanges(fixed, candidate).length > 0,
      "the target-branch compatibility check still refuses it",
    );
  });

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

  // Outputs run the other way (DP-204): what a client validates against.
  const withOutput = (schema?: JsonSchema): McpContractSnapshot => {
    const copy = structuredClone(fixed);
    const tool = copy.tools.find((t) => t.name === "search_contacts")!;
    tool.outputSchema = schema ?? {
      type: "object",
      properties: {
        total: { type: "integer" },
        contacts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              email: { type: ["string", "null"] },
            },
            required: ["id"],
          },
        },
      },
      required: ["total", "contacts"],
    };
    return copy;
  };
  const outputOf = (c: McpContractSnapshot) =>
    c.tools.find((t) => t.name === "search_contacts")!
      .outputSchema as JsonSchema & {
      properties: Record<string, JsonSchema>;
      required: string[];
    };
  const outputCases: Array<
    [string, (c: McpContractSnapshot) => void, boolean]
  > = [
    [
      "an output schema removed",
      (c) => {
        delete c.tools.find((t) => t.name === "search_contacts")!.outputSchema;
      },
      true,
    ],
    [
      "a required output property removed",
      (c) => {
        delete outputOf(c).properties.contacts;
        outputOf(c).required = ["total"];
      },
      true,
    ],
    [
      "a guaranteed output property made optional",
      (c) => {
        outputOf(c).required = ["contacts"];
      },
      true,
    ],
    [
      "an output type widened to null",
      (c) => {
        outputOf(c).properties.total = { type: ["integer", "null"] };
      },
      true,
    ],
    [
      "a new output property",
      (c) => {
        outputOf(c).properties.page = { type: "integer" };
      },
      false,
    ],
    [
      "an output type narrowed",
      (c) => {
        const items = outputOf(c).properties.contacts!.items as JsonSchema & {
          properties: Record<string, JsonSchema>;
        };
        items.properties.email = { type: "string" };
      },
      false,
    ],
  ];
  for (const [name, change, breaking] of outputCases) {
    it(`calls ${name} ${breaking ? "breaking" : "not breaking"}`, () => {
      const baseline = withOutput();
      const candidate = structuredClone(baseline);
      change(candidate);
      assert.equal(
        breakingChanges(baseline, candidate).length > 0,
        breaking,
        formatDifferences(compareMcpContracts(baseline, candidate)),
      );
    });
  }

  it("detects a lost output guarantee for a key without a property declaration", () => {
    const required = withOutput({ type: "object", required: ["id"] });
    const optional = withOutput({ type: "object" });
    assert.deepEqual(
      breakingChanges(required, optional).map((difference) => difference.path),
      ["outputSchema.required"],
    );
    assert.deepEqual(
      compareMcpContracts(optional, required).map(({ path, severity }) => [
        path,
        severity,
      ]),
      [["outputSchema.required", "changed"]],
    );
  });

  it("checks each new output property against the baseline's fallback schema", () => {
    const baselineSchema = {
      type: "object",
      additionalProperties: { type: "string", maxLength: 8 },
    };
    const baseline = withOutput(baselineSchema);
    const candidate = (label: JsonSchema) =>
      withOutput({ ...baselineSchema, properties: { label } });

    assert.deepEqual(
      breakingChanges(baseline, candidate({ type: "string", maxLength: 4 })),
      [],
    );
    assert.deepEqual(
      breakingChanges(
        baseline,
        candidate({ type: "string", maxLength: 12 }),
      ).map((difference) => difference.path),
      ["outputSchema.properties.label.maxLength"],
    );
    assert.ok(
      breakingChanges(baseline, candidate({ type: "number" })).some(
        (difference) =>
          difference.path === "outputSchema.properties.label.type",
      ),
    );
  });

  it("calls a first output schema additive", () => {
    assert.deepEqual(severities(compareMcpContracts(fixed, withOutput())), [
      "additive",
    ]);
  });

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
