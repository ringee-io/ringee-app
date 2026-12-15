import { getMcpTool } from "@ringee-io/agent";
import type { Command } from "commander";
import { getClient, run } from "../client.js";
import { json } from "../ui.js";

function parseInput(raw: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("--input must be a JSON object.");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("--input must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

export function registerCall(program: Command): void {
  program
    .command("call <tool>")
    .description("Invoke an MCP tool by name and print its JSON result")
    .option("--input <json>", "tool arguments as a JSON object", "{}")
    .option(
      "-y, --yes",
      "confirm a sensitive, destructive or unclassified tool",
    )
    .addHelpText(
      "after",
      '\nExample\n  ringee call search_contacts --input \'{"query":"acme"}\' --json',
    )
    .action((name: string, options: { input: string; yes?: boolean }) =>
      run(
        async () => {
          const input = parseInput(options.input);
          const policy = getMcpTool(name)?.operation.policy;
          if (!options.yes) {
            if (policy) {
              if (
                policy.confirmation !== "none" ||
                policy.sensitivity === "sensitive" ||
                policy.sensitivity === "destructive"
              ) {
                throw new Error(
                  `${name} requires human confirmation. Pass --yes after confirming.`,
                );
              }
            } else {
              const tool = await getClient().mcp.findTool(name);
              if (!tool)
                throw new Error(
                  `The server does not advertise the MCP tool ${name}.`,
                );
              if (
                tool.annotations?.readOnlyHint !== true ||
                tool.annotations.destructiveHint === true
              ) {
                throw new Error(
                  `${name} requires --yes unless the server advertises it as read-only.`,
                );
              }
            }
          }
          json(await getClient().call(name, input));
        },
        { emitRefusalJson: true },
      ),
    );
}
