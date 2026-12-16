#!/usr/bin/env node
/**
 * Copy the built ChatGPT card bundle into the backend, which serves the same
 * cards from the canonical MCP endpoint (`https://api.ringee.io/api/mcp`,
 * MCP-010). The backend image is built from the backend's own sources, so the
 * bundle travels as a generated module rather than as a build artifact.
 *
 *   pnpm widgets:sync      # builds the bundle, then runs this script
 *
 * Output: apps/backend/src/generated/chatgpt-widgets/index.ts. It records a
 * digest of the card sources; apps/backend/src/mcp/mcp.chatgpt-cards.spec.ts
 * recomputes it and fails while the copy is stale.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(appRoot, "../..");

/**
 * Everything the bundle is built from, relative to apps/chatgpt-app. The
 * cards import only types from @ringee-io/agent, which the build erases.
 * Keep in step with WIDGET_SOURCES in mcp.chatgpt-cards.spec.ts.
 */
const WIDGET_SOURCES = [
  "widgets",
  "src/components",
  "src/lib",
  "src/app/globals.css",
  "scripts/build-widgets.mjs",
  "package.json",
  "postcss.config.mjs",
  "tsconfig.json",
];

function listFiles(path) {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return [path];
  return readdirSync(path)
    .filter((name) => !name.startsWith("."))
    .flatMap((name) => listFiles(join(path, name)));
}

/** sha256 over every source file's relative path and content, in path order. */
function widgetSourcesDigest() {
  const hash = createHash("sha256");
  const files = WIDGET_SOURCES.flatMap((source) =>
    listFiles(join(appRoot, source)),
  )
    .map((file) => relative(appRoot, file).split(sep).join("/"))
    .sort();
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(join(appRoot, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

const js = readFileSync(resolve(appRoot, "dist/widgets/widget.js"), "utf8");
const css = readFileSync(resolve(appRoot, "dist/widgets/widget.css"), "utf8");
if (!js || !css) {
  throw new Error("The widget bundle is empty. Run build:widgets first.");
}

const out = resolve(
  repoRoot,
  "apps/backend/src/generated/chatgpt-widgets/index.ts",
);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  `// GENERATED FILE — do not edit.
// Source: apps/chatgpt-app (widgets/, src/components, src/lib, globals.css),
// built by build-widgets.mjs. Change the cards there and run \`pnpm widgets:sync\`;
// apps/backend/src/mcp/mcp.chatgpt-cards.spec.ts fails while this copy is stale.
/* eslint-disable */

/** Digest of the card sources this bundle was built from. */
export const WIDGET_SOURCES_SHA256 = ${JSON.stringify(widgetSourcesDigest())};

/** The card bundle (React + the Ringee components), an ES module. */
export const WIDGET_JS: string = ${JSON.stringify(js)};

/** The cards' compiled Tailwind styles. */
export const WIDGET_CSS: string = ${JSON.stringify(css)};
`,
);
console.log(`✓ Card bundle copied → ${relative(repoRoot, out)}`);
