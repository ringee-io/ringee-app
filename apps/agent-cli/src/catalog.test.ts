import assert from "node:assert/strict";
import { test } from "node:test";
import { OPERATIONS, TOOL_CATALOG } from "@ringee-io/agent";
import type { Command } from "commander";
import { commandLeaves, OPERATIONS_BY_COMMAND } from "./catalog.js";
import { buildProgram } from "./program.js";

/** Local and transport commands do not represent workspace operations. */
const infrastructure = {
  login: "Authorize and store a credential using the CLI device flow",
  logout: "Revoke and clear the terminal's saved credential",
  "config show": "Display the terminal's connection settings",
  "config check": "Discover the remote server's tool list",
  tools: "Print the locally installed agent catalog",
  flow: "Print agent workflow guidance",
  prompt: "Print the agent's system prompt",
  call: "Invoke any MCP tool using its own operation binding",
};

function assertCatalogCommands(program: Command): void {
  const paths = commandLeaves(program)
    .map(({ path }) => path)
    .sort();
  assert.deepEqual(
    paths,
    [
      ...new Set([
        ...OPERATIONS_BY_COMMAND.keys(),
        ...Object.keys(infrastructure),
      ]),
    ].sort(),
    "Every CLI command needs a catalog binding or an infrastructure reason",
  );
}

test("registered commands match the operation catalog (DP-502)", () => {
  assertCatalogCommands(buildProgram());
  for (const [path, reason] of Object.entries(infrastructure)) {
    assert.ok(reason.trim(), `${path}: state why it has no catalog operation`);
    assert.ok(
      !OPERATIONS_BY_COMMAND.has(path),
      `${path}: remove its exemption`,
    );
  }
});

test("a newly registered command without a catalog binding fails (DP-502)", () => {
  const program = buildProgram();
  const contacts = program.commands.find(
    (command) => command.name() === "contacts",
  )!;
  contacts.command("undeclared");
  assert.throws(() => assertCatalogCommands(program), /contacts undeclared/);
});

test("catalog examples name real commands", () => {
  const commands = commandLeaves(buildProgram()).map(
    ({ path }) => `ringee ${path}`,
  );
  const examples = [
    ...TOOL_CATALOG.map((entry) => entry.cli),
    ...OPERATIONS.flatMap(({ interfaces }) =>
      interfaces.cli.status === "available" && interfaces.cli.example
        ? [interfaces.cli.example]
        : [],
    ),
  ];
  for (const example of examples) {
    assert.ok(
      commands.some(
        (command) => example === command || example.startsWith(`${command} `),
      ),
      example,
    );
  }
});
