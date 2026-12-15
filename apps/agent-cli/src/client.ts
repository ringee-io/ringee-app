import {
  RingeeAgentConfig,
  RingeeClient,
  RingeeConfigError,
  RingeeMcpError,
  hasConfig,
  resolveConfig as resolveAgentConfig,
} from "@ringee-io/agent";
import manifest from "../package.json" with { type: "json" };
import { readSavedLogin } from "./credentials.js";
import { c, fail, json, line, wantsJson } from "./ui.js";

/** The published version: what `ringee --version` prints and Ringee sees. */
export const CLI_VERSION = manifest.version;

/**
 * The `clientInfo` this CLI sends over MCP. Ringee counts CLI usage by it, so
 * keep it stable.
 */
export const CLI_CLIENT_NAME = "ringee-cli";
export const CLI_USER_AGENT = `${CLI_CLIENT_NAME}/${CLI_VERSION}`;

let cached: RingeeClient | null = null;

/** Explicit credentials first. The old UUID URL yields to a usable login. */
export function resolveConfig(): RingeeAgentConfig {
  const saved = readSavedLogin();
  const config = resolveAgentConfig(process.env, saved);
  if (config.source !== "env:RINGEE_USER_ID") return config;

  const warning =
    "RINGEE_BACKEND_URL + RINGEE_USER_ID selects a retired MCP URL (410 Gone).";
  if (saved?.apiKey || process.env.RINGEE_API_KEY) {
    const resolved = resolveAgentConfig(
      {
        ...process.env,
        RINGEE_USER_ID: undefined,
        RINGEE_BACKEND_URL: process.env.RINGEE_API_KEY
          ? process.env.RINGEE_BACKEND_URL
          : undefined,
      },
      saved,
    );
    const source =
      resolved.source === "login" ? "your saved login" : "RINGEE_API_KEY";
    process.stderr.write(`${warning} Using ${source}.\n`);
    return resolved;
  }
  process.stderr.write(`${warning} Run ringee login or set RINGEE_API_KEY.\n`);
  return config;
}

/**
 * Build (once) a RingeeClient from the environment or the saved login. Exits
 * with a friendly message if neither is there.
 */
export function getClient(): RingeeClient {
  if (cached) return cached;
  try {
    cached = RingeeClient.fromConfig(resolveConfig(), {
      clientName: CLI_CLIENT_NAME,
      clientVersion: CLI_VERSION,
      detectLegacyRefusals: true,
    });
    return cached;
  } catch (err) {
    if (err instanceof RingeeConfigError) {
      fail("You're not logged in to Ringee.");
      const help = [
        "",
        `  Run ${c.bold("ringee login")} to authorize this terminal in your browser.`,
        "",
        c.dim(
          "  For CI or agents: set RINGEE_API_KEY (Settings → Connectors → API keys).",
        ),
      ].join("\n");
      if (wantsJson()) process.stderr.write(`${help}\n`);
      else line(help);
      process.exit(1);
    }
    throw err;
  }
}

export { hasConfig };

/** Standard error handler for command actions. */
export async function run(
  fn: () => Promise<void>,
  { emitRefusalJson = false } = {},
): Promise<void> {
  try {
    await fn();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected error";
    if (
      wantsJson() &&
      err instanceof RingeeMcpError &&
      (emitRefusalJson || err.legacyRefusal)
    ) {
      const result = err.raw;
      if (
        result &&
        typeof result === "object" &&
        "ok" in result &&
        result.ok === false
      ) {
        json(result);
      }
    }
    fail(message);
    process.exitCode = 1;
  } finally {
    if (cached) {
      await cached.close().catch(() => undefined);
      cached = null;
    }
  }
}
