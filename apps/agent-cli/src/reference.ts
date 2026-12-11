import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { OPERATIONS, type Operation } from "@ringee-io/agent";
import type { Command } from "commander";
import { buildProgram } from "./program.js";

/**
 * DP-206 — the CLI reference, generated from the command tree itself and the
 * operation catalog: every command with its arguments and flags, and the
 * catalog operation (and MCP tool) it runs. Committed at REFERENCE_PATH and
 * kept fresh by `reference.test.ts`; `pnpm docs:generate` rewrites it.
 */
export const REFERENCE_PATH = "docs/developer-platform/generated/cli.md";

const escapeCell = (text: string) =>
  text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Command path (`contacts search`) → the operations whose CLI cell names it. */
function operationsByCommand(): Map<string, Operation[]> {
  const map = new Map<string, Operation[]>();
  for (const operation of OPERATIONS) {
    const cli = operation.interfaces.cli;
    if (cli.status !== "available") continue;
    for (const command of cli.commands) {
      map.set(command, [...(map.get(command) ?? []), operation]);
    }
  }
  return map;
}

function usage(path: string, command: Command): string {
  const args = command.registeredArguments.map((arg) => {
    const name = `${arg.name()}${arg.variadic ? "..." : ""}`;
    return arg.required ? `<${name}>` : `[${name}]`;
  });
  return ["ringee", path, ...args].join(" ");
}

function operationText(operation: Operation): string {
  const mcp = operation.interfaces.mcp;
  const tool =
    mcp.status === "available" && "tool" in mcp
      ? `, MCP \`${mcp.tool.name}\``
      : "";
  return `\`${operation.id}\` (${operation.matrixId}${tool})`;
}

/**
 * The confirmation an operation needs, as this command takes it. `human` is a
 * person's go-ahead, which an assistant gets before running the command; the
 * command never prompts. `--yes` is named only where the command declares it.
 */
const CONFIRMATION: Record<
  Operation["policy"]["confirmation"],
  (takesYes: boolean) => string
> = {
  none: () => "",
  human: (takesYes) =>
    takesYes
      ? "A person confirms first: the command refuses to run without `--yes`, which an assistant passes only after the person agrees."
      : "A person confirms first: an assistant asks before running it, since the command itself does not ask.",
  flag: (takesYes) =>
    `Needs explicit confirmation${takesYes ? " (`--yes`)" : ""}.`,
  double: (takesYes) =>
    `Needs explicit confirmation and a value read back${takesYes ? " (`--yes` and the flag it names)" : ""}.`,
};

export function renderCliReference(program: Command = buildProgram()): string {
  const byCommand = operationsByCommand();
  const lines = [
    "# `ringee` CLI reference",
    "",
    "Generated from the CLI's command tree and the operation catalog",
    "(`packages/agent/src/operations`) by `pnpm docs:generate`; do not edit by",
    "hand. It describes the source, which may be ahead of the published",
    "package. Every command also takes the global `--json` flag.",
    "",
  ];
  const groups = [...program.commands].sort((a, b) =>
    a.name().localeCompare(b.name()),
  );
  for (const group of groups) {
    const leaves = group.commands.length
      ? group.commands.map((command) => ({
          path: `${group.name()} ${command.name()}`,
          command,
        }))
      : [{ path: group.name(), command: group }];
    lines.push(`## ${group.name()}`, "", group.description(), "");
    for (const { path, command } of leaves) {
      const operations = byCommand.get(path) ?? [];
      lines.push(
        `### \`${usage(path, command)}\``,
        "",
        command.description(),
        "",
      );
      if (operations.length) {
        lines.push(
          `Operation: ${operations.map(operationText).join("; ")}.`,
          "",
        );
        const takesYes = command.options.some(
          (option) => option.long === "--yes",
        );
        const confirmation = operations
          .map((operation) =>
            CONFIRMATION[operation.policy.confirmation](takesYes),
          )
          .find(Boolean);
        if (confirmation) lines.push(confirmation, "");
      }
      const options = command.options.filter((option) => !option.hidden);
      if (options.length) {
        lines.push(
          "| Flag | Description |",
          "| --- | --- |",
          ...options.map(
            (option) =>
              `| \`${escapeCell(option.flags)}\` | ${escapeCell(option.description)} |`,
          ),
          "",
        );
      }
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** The reference as `pnpm format` would write it. */
export function formattedCliReference(repoRoot: string): string {
  return execFileSync(
    join(repoRoot, "node_modules/.bin/prettier"),
    ["--stdin-filepath", REFERENCE_PATH],
    { cwd: repoRoot, input: renderCliReference(), encoding: "utf8" },
  );
}
