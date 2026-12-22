import type { McpToolSnapshot } from "./json-schema-compat";

/** Every `description` inside an input schema, however deep. */
function parameterDescriptions(schema: unknown): string[] {
  if (!schema || typeof schema !== "object") return [];
  return Object.entries(schema).flatMap(([key, value]) =>
    key === "description" && typeof value === "string"
      ? [value]
      : parameterDescriptions(value),
  );
}

/**
 * The tool and parameter descriptions that tell the model how to behave or
 * which other tool to use. Ringee declares to Claude's Connectors Directory
 * that there are none; that guidance belongs in the server instructions.
 */
export function instructingDescriptions(
  tools: readonly McpToolSnapshot[],
): string[] {
  const names = tools.map((tool) => tool.name).join("|");
  const instructions = [
    /\b(?:always|never|do not|don't) (?:auto-confirm|call|confirm|fetch|pass|read|retry|run|use)\b/i,
    /\b(?:confirm with|back to) the (?:human|user)\b/i,
    new RegExp(
      `\\b(?:fetch|pass|poll|resolve|run|see|use)\\b[^.]*\\b(?:${names})\\b`,
      "i",
    ),
    new RegExp(`\\bcall (?:${names})\\b`, "i"),
  ];
  return tools.flatMap((tool) =>
    [tool.description, ...parameterDescriptions(tool.inputSchema)]
      .filter((text) => instructions.some((pattern) => pattern.test(text)))
      .map((text) => `${tool.name}: ${text}`),
  );
}
