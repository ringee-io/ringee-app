import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BACKEND_COPY_DIR,
  listBackendCopy,
  renderBackendCopy,
  staleBackendCopy,
} from "./backend-copy.js";

/**
 * `pnpm contracts:sync` rewrites the backend's copy of the tool contracts;
 * `--check` only reports whether it is stale (exit code 1).
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

if (process.argv.includes("--check")) {
  const stale = staleBackendCopy(repoRoot);
  if (stale.length) {
    process.stderr.write(
      `The backend copy of the agent contracts is stale:\n${stale
        .map((path) => `  ${path}`)
        .join("\n")}\nRun: pnpm contracts:sync\n`,
    );
    process.exit(1);
  }
  process.stdout.write("The backend copy of the agent contracts is fresh.\n");
} else {
  const files = renderBackendCopy(repoRoot);
  for (const path of listBackendCopy(repoRoot)) {
    if (!files.has(path)) rmSync(join(repoRoot, path));
  }
  for (const [path, content] of files) {
    mkdirSync(dirname(join(repoRoot, path)), { recursive: true });
    writeFileSync(join(repoRoot, path), content);
  }
  process.stdout.write(`Wrote ${files.size} files to ${BACKEND_COPY_DIR}.\n`);
}
