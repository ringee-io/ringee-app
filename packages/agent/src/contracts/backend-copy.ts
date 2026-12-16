import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * DP-203 — the backend's copy of the tool contracts.
 *
 * The MCP server must register exactly the schemas and tool definitions this
 * package declares, but it cannot import the package: it is ESM
 * (`"type": "module"`), and the backend is CommonJS — ts-node refuses it,
 * `nest build` leaves the alias unresolved and the image does not copy it
 * (docs/developer-platform/PROGRESS.md, DP-006). So the backend compiles a
 * generated copy of `src/schemas` and `src/operations`, with relative imports
 * written without the `.js` extension CommonJS cannot resolve to a `.ts` file.
 *
 * The copy is committed and checked: `pnpm contracts:sync` rewrites it, and
 * `backend-copy.test.ts` fails while it differs from what this would write.
 */

/** Folders of this package copied into the backend, relative to `src`. */
export const COPIED_FOLDERS = ["schemas", "operations"] as const;

/** Where the copy lives, relative to the repository root. */
export const BACKEND_COPY_DIR = "apps/backend/src/generated/agent-contracts";

/** Relative import specifiers ending in `.js`, in `from "…"` clauses. */
const RELATIVE_JS_IMPORT = /(from\s+["'])(\.{1,2}\/[^"']+)\.js(["'])/g;

function header(source: string): string {
  return [
    "// GENERATED FILE — do not edit.",
    `// Source: ${source}. Change it there and run \`pnpm contracts:sync\`;`,
    "// packages/agent/src/contracts/backend-copy.test.ts fails while this copy",
    "// is stale (docs/developer-platform/PROGRESS.md, DP-203).",
    "",
  ].join("\n");
}

/** What one source file becomes in the backend copy. */
export function toBackendSource(sourcePath: string, text: string): string {
  return header(sourcePath) + text.replace(RELATIVE_JS_IMPORT, "$1$2$3");
}

/**
 * The full copy: backend path (relative to the repository root) → content.
 * Test files stay out.
 */
export function renderBackendCopy(repoRoot: string): Map<string, string> {
  const files = new Map<string, string>();
  const packageSrc = join(repoRoot, "packages/agent/src");
  for (const folder of COPIED_FOLDERS) {
    const dir = join(packageSrc, folder);
    for (const name of readdirSync(dir).sort()) {
      if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
      const sourcePath = relative(repoRoot, join(dir, name));
      files.set(
        `${BACKEND_COPY_DIR}/${folder}/${name}`,
        toBackendSource(sourcePath, readFileSync(join(dir, name), "utf8")),
      );
    }
  }
  return files;
}

/** Files of the copy on disk, relative to the repository root. */
export function listBackendCopy(repoRoot: string): string[] {
  const out: string[] = [];
  for (const folder of COPIED_FOLDERS) {
    const dir = join(repoRoot, BACKEND_COPY_DIR, folder);
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      out.push(`${BACKEND_COPY_DIR}/${folder}/${name}`);
    }
  }
  return out;
}

/** Paths whose content differs, plus files that should not be there. */
export function staleBackendCopy(repoRoot: string): string[] {
  const expected = renderBackendCopy(repoRoot);
  const stale: string[] = [];
  for (const [path, content] of expected) {
    let current: string | null = null;
    try {
      current = readFileSync(join(repoRoot, path), "utf8");
    } catch {
      current = null;
    }
    if (current !== content) stale.push(path);
  }
  for (const path of listBackendCopy(repoRoot)) {
    if (!expected.has(path)) stale.push(path);
  }
  return stale.sort();
}
