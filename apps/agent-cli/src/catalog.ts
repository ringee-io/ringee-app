import { MCP_TOOLS, OPERATIONS, type Operation } from "@ringee-io/agent";
import type { Command } from "commander";

/** Curated command paths mapped to the operations they expose. */
export const OPERATIONS_BY_COMMAND = new Map<string, Operation[]>();
for (const operation of OPERATIONS) {
  const cli = operation.interfaces.cli;
  if (cli.status !== "available") continue;
  for (const path of cli.commands) {
    const operations = OPERATIONS_BY_COMMAND.get(path) ?? [];
    operations.push(operation);
    OPERATIONS_BY_COMMAND.set(path, operations);
  }
}

export function commandLeaves(
  group: Command,
  prefix = "",
): Array<{ path: string; command: Command }> {
  return group.commands.flatMap((command) => {
    const path = prefix ? `${prefix} ${command.name()}` : command.name();
    return command.commands.length
      ? commandLeaves(command, path)
      : [{ path, command }];
  });
}

/** Add catalog details while keeping the descriptions of individual flags. */
export function addCatalogHelp(program: Command): void {
  for (const { path, command } of commandLeaves(program)) {
    const operations = OPERATIONS_BY_COMMAND.get(path);
    if (!operations) continue;
    const details = operations.map((operation) => {
      const tools = MCP_TOOLS.filter((entry) => entry.operation === operation)
        .map(({ tool }) => tool.name)
        .join(", ");
      return `  ${operation.summary}${tools ? ` [MCP: ${tools}]` : ""}`;
    });
    command.addHelpText("after", `\nCatalog operations\n${details.join("\n")}`);
  }
}
