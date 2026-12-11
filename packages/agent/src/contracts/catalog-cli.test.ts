import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { OPERATIONS } from "../operations/index.js";
import { TOOL_CATALOG } from "../tools/catalog.js";

/**
 * The catalog's `cli` examples are printed by `ringee tools` and copied into
 * skills and docs, so each one must name a command the CLI declares. Two of
 * them named `ringee workspaces …` while the command is `ringee workspace …`
 * (docs/developer-platform/AUDIT.md, D-05).
 */
const commandsDir = new URL(
  "../../../../apps/agent-cli/src/commands/",
  import.meta.url,
);

/** Command paths as commander declares them: `program.command("x")` starts a group. */
function declaredCommands(): Set<string> {
  const commands = new Set<string>();
  for (const file of readdirSync(commandsDir)) {
    if (!file.endsWith(".ts")) continue;
    const source = readFileSync(new URL(file, commandsDir), "utf8");
    let group: string | null = null;
    for (const match of source.matchAll(/\.command\(\s*"([\w-]+)/g)) {
      const before = source.slice(0, match.index).trimEnd();
      if (before.endsWith("program")) {
        group = match[1]!;
        commands.add(group);
      } else if (group) {
        commands.add(`${group} ${match[1]!}`);
      }
    }
  }
  return commands;
}

const commands = declaredCommands();
const groups = new Set(
  [...commands]
    .filter((command) => command.includes(" "))
    .map((command) => command.split(" ")[0]!),
);

function isDeclaredExample(example: string): boolean {
  const words = example.replace(/^ringee /, "").split(" ");
  return groups.has(words[0]!)
    ? words.length >= 2 && commands.has(words.slice(0, 2).join(" "))
    : commands.has(words[0]!);
}

test("finds the CLI's commands", () => {
  for (const known of ["contacts search", "workspace use", "login"]) {
    assert.ok(commands.has(known), known);
  }
});

test("every catalog CLI example names a declared command", () => {
  const unknown = TOOL_CATALOG.filter(
    (entry) => !isDeclaredExample(entry.cli),
  ).map((entry) => `${entry.tool}: ${entry.cli}`);
  assert.deepEqual(unknown, []);
});

test("every CLI command the operation catalog declares exists", () => {
  const unknown = OPERATIONS.flatMap((operation) => {
    const cli = operation.interfaces.cli;
    if (cli.status !== "available") return [];
    return [
      ...cli.commands.filter((command) => !commands.has(command)),
      ...(cli.example && !isDeclaredExample(cli.example) ? [cli.example] : []),
    ].map((name) => `${operation.id}: ${name}`);
  });
  assert.deepEqual(unknown, []);
});

test("would notice an example naming a command that does not exist (negative check)", () => {
  assert.equal(isDeclaredExample("ringee workspaces list"), false);
  assert.equal(isDeclaredExample("ringee contacts seach acme"), false);
  assert.equal(isDeclaredExample("ringee contacts"), false);
  assert.equal(isDeclaredExample("ringee contacts search acme"), true);
  assert.equal(isDeclaredExample("ringee login"), true);
});
