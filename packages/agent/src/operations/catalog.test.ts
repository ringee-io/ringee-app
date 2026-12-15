import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MATRIX_ORDER,
  MCP_TOOLS,
  OPERATIONS,
  getMcpTool,
  getOperation,
  operationsInMatrixOrder,
  type InterfaceName,
  type Operation,
} from "./index.js";

/**
 * DP-202. The catalog is the one declaration of every programmable
 * operation: these tests keep it complete and its policy consistent with the
 * hints MCP clients receive. The backend checks the other half (every
 * registered tool comes from here, every named service method and event
 * exists): apps/backend/src/mcp/mcp.catalog.spec.ts.
 */

const INTERFACES: InterfaceName[] = ["public", "mcp", "cli"];

test("covers the 79 inventoried operations, once each", () => {
  assert.equal(OPERATIONS.length, 79);
  assert.equal(new Set(OPERATIONS.map((o) => o.id)).size, 79, "duplicate id");
  assert.equal(
    new Set(OPERATIONS.map((o) => o.matrixId)).size,
    79,
    "duplicate matrix row",
  );
  for (const operation of OPERATIONS) {
    assert.equal(getOperation(operation.id), operation);
    assert.match(
      operation.id,
      /^[a-z][a-zA-Z]*(\.[a-z][a-zA-Z]*)+$/,
      operation.id,
    );
    assert.ok(
      (MATRIX_ORDER as readonly string[]).includes(
        operation.matrixId.split("-")[0]!,
      ),
      `${operation.id}: unknown matrix prefix ${operation.matrixId}`,
    );
  }
  assert.equal(operationsInMatrixOrder()[0]?.matrixId, "WS-1");
  assert.equal(operationsInMatrixOrder().at(-1)?.matrixId, "MS-1");
});

test("every eligible Contacts pilot binding is aligned", () => {
  for (const id of [
    "contacts.search",
    "contacts.get",
    "contacts.getActivity",
    "contacts.create",
    "contacts.upsert",
    "contacts.update",
    "contacts.delete",
    "contacts.addNote",
  ]) {
    const operation = getOperation(id);
    assert.ok(operation, id);
    assert.equal(operation.parity.oneImplementation, true, id);
    for (const [name, binding] of Object.entries(operation.interfaces)) {
      if (
        (id === "contacts.get" && name !== "public") ||
        (id === "contacts.getActivity" && name === "public")
      ) {
        assert.equal(binding.status, "excluded", `${id} ${name}`);
      } else {
        assert.ok(
          binding.status === "available" && binding.consistent,
          `${id} ${name}`,
        );
      }
    }
  }
});

test("every interface is declared: available, missing, deferred, excluded or not applicable", () => {
  assert.deepEqual(bindingProblems(OPERATIONS), []);
});

function bindingProblems(operations: readonly Operation[]): string[] {
  const problems: string[] = [];
  const hasText = (value: unknown) =>
    typeof value === "string" && value.trim().length > 0;
  for (const operation of operations) {
    for (const name of INTERFACES) {
      const binding = operation.interfaces[name] as unknown as Record<
        string,
        unknown
      >;
      const at = `${operation.id} ${name}`;
      switch (binding?.status) {
        case "available":
          if (binding.consistent === false && !hasText(binding.gap)) {
            problems.push(`${at}: a partial cell must say what differs (gap)`);
          }
          break;
        case "missing":
          if (!hasText(binding.plan))
            problems.push(`${at}: missing without a plan`);
          break;
        case "deferred":
          if (!hasText(binding.decision) || !hasText(binding.reason)) {
            problems.push(`${at}: deferred without a decision and reason`);
          }
          break;
        case "excluded":
        case "not_applicable":
          if (!hasText(binding.reason)) problems.push(`${at}: no reason`);
          break;
        default:
          problems.push(`${at}: unknown status ${String(binding?.status)}`);
      }
    }
  }
  return problems;
}

test("an exclusion needs a written reason (DP-502)", () => {
  const operation = getOperation("workspaces.list")!;
  assert.deepEqual(
    bindingProblems([
      {
        ...operation,
        interfaces: {
          ...operation.interfaces,
          public: { status: "excluded", reason: " " },
        },
      },
    ]),
    ["workspaces.list public: no reason"],
  );
});

test("available cells name what serves them", () => {
  const problems: string[] = [];
  for (const operation of OPERATIONS) {
    const { public: rest, mcp, cli } = operation.interfaces;
    if (rest.status === "available" && rest.routes.length === 0) {
      problems.push(`${operation.id}: public without routes`);
    }
    if (cli.status === "available" && cli.commands.length === 0) {
      problems.push(`${operation.id}: cli without commands`);
    }
    if (mcp.status === "available" && !("tool" in mcp)) {
      if (mcp.consistent) {
        problems.push(`${operation.id}: only an owned tool is consistent`);
      }
      if (
        "embeddedIn" in mcp &&
        mcp.embeddedIn &&
        !getMcpTool(mcp.embeddedIn)
      ) {
        problems.push(`${operation.id}: embedded in unknown ${mcp.embeddedIn}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test("each MCP tool has one owning operation, with a CLI example", () => {
  const names = MCP_TOOLS.map(({ tool }) => tool.name);
  assert.equal(new Set(names).size, names.length, "a tool with two owners");
  for (const { operation, tool } of MCP_TOOLS) {
    assert.match(tool.name, /^[a-z]+(_[a-z]+)*$/, tool.name);
    assert.ok(tool.description.length > 40, `${tool.name}: no description`);
    const cli = operation.interfaces.cli;
    assert.ok(
      cli.status === "available" && cli.example?.startsWith("ringee "),
      `${operation.id}: the CLI example is printed by \`ringee config tools\``,
    );
  }
});

/** The MCP hints follow from the policy; assistants act on both. */
function policyProblems(operation: Operation): string[] {
  const { policy } = operation;
  const binding = operation.interfaces.mcp;
  const tool =
    binding.status === "available" && "tool" in binding ? binding.tool : null;
  const out: string[] = [];
  const say = (message: string) => out.push(`${operation.id}: ${message}`);

  if (policy.sensitivity === "destructive" && policy.confirmation === "none") {
    say("a destructive operation must be confirmed");
  }
  if (
    (policy.billing === "ringee_credits" ||
      policy.billing === "provider_credits") &&
    policy.confirmation === "none"
  ) {
    say("an operation that spends credits must be confirmed");
  }
  if (policy.sensitivity === "read") {
    if (policy.idempotency !== "safe") say("a read is safe to repeat");
    if (policy.confirmation !== "none") say("a read needs no confirmation");
  } else if (policy.idempotency === "safe") {
    say("only reads are `safe`; a write is natural, key or none");
  }
  if (!tool) return out;

  const hints = tool.annotations;
  if (hints.readOnlyHint !== (policy.sensitivity === "read")) {
    say("readOnlyHint must be true exactly for reads");
  }
  if (hints.destructiveHint !== (policy.sensitivity === "destructive")) {
    say("destructiveHint must be true exactly for destructive operations");
  }
  if (
    hints.idempotentHint !==
    (policy.idempotency === "safe" || policy.idempotency === "natural")
  ) {
    say("idempotentHint must be true exactly for safe and natural repeats");
  }
  const input = Object.keys(tool.input);
  if (policy.confirmation === "flag" || policy.confirmation === "double") {
    if (!input.includes("confirm")) say("a flag confirmation needs `confirm`");
  }
  if (
    policy.confirmation === "double" &&
    !input.some((name) => name.startsWith("confirm") && name !== "confirm")
  ) {
    say("a double confirmation needs a second confirm* value");
  }
  if (policy.idempotency === "key" && !input.includes("idempotencyKey")) {
    say("a keyed operation takes `idempotencyKey`");
  }
  return out;
}

test("policy and MCP hints agree for every operation", () => {
  assert.deepEqual(OPERATIONS.flatMap(policyProblems), []);
});

test("notices a hint that contradicts the policy (negative check)", () => {
  const owner = getMcpTool("remove_from_dnc")?.operation;
  assert.ok(owner, "remove_from_dnc is needed by this check");
  const changed = structuredClone({
    ...owner,
    interfaces: {
      ...owner.interfaces,
      mcp: { ...owner.interfaces.mcp, tool: undefined },
    },
  }) as unknown as Operation;
  const tool = getMcpTool("remove_from_dnc")!.tool;
  (changed.interfaces.mcp as unknown as { tool: unknown }).tool = {
    ...tool,
    annotations: { ...tool.annotations, destructiveHint: false },
  };
  changed.policy = { ...changed.policy, confirmation: "none" };
  const problems = policyProblems(changed).join("\n");
  assert.match(problems, /destructive operation must be confirmed/);
  assert.match(problems, /destructiveHint/);
});

test("the matrix rows keep their verdicts", () => {
  for (const operation of OPERATIONS) {
    assert.ok(operation.parity.action.length > 0, operation.id);
    const marks = INTERFACES.map((name) => operation.interfaces[name].status);
    if (marks.every((mark) => mark === "excluded")) {
      assert.equal(
        operation.parity.status,
        "Intentionally excluded",
        operation.id,
      );
    }
  }
});
