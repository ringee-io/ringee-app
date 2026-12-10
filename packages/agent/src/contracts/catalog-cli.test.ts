import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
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

test("finds the CLI's commands", () => {
  for (const known of ["contacts search", "workspace use", "login"]) {
    assert.ok(commands.has(known), known);
  }
});

test("every catalog CLI example names a declared command", () => {
  const unknown = TOOL_CATALOG.filter((entry) => {
    const words = entry.cli.replace(/^ringee /, "").split(" ");
    return (
      !commands.has(words.slice(0, 2).join(" ")) && !commands.has(words[0]!)
    );
  }).map((entry) => `${entry.tool}: ${entry.cli}`);
  assert.deepEqual(unknown, []);
});

test("would notice an example naming a command that does not exist (negative check)", () => {
  assert.equal(commands.has("workspaces list"), false);
  assert.equal(commands.has("workspaces"), false);
});
