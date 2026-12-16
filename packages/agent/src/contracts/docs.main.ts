import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderDocs } from "./docs.js";

/**
 * `pnpm docs:generate` rewrites the documentation generated from the operation
 * catalog (DP-206); `--check` only reports stale files (exit code 1).
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const files = renderDocs(repoRoot);

if (process.argv.includes("--check")) {
  const stale = [...files].filter(([path, content]) => {
    try {
      return readFileSync(join(repoRoot, path), "utf8") !== content;
    } catch {
      return true;
    }
  });
  if (stale.length) {
    process.stderr.write(
      `Generated documentation is stale:\n${stale
        .map(([path]) => `  ${path}`)
        .join("\n")}\nRun: pnpm docs:generate\n`,
    );
    process.exit(1);
  }
  process.stdout.write("Generated documentation is fresh.\n");
} else {
  for (const [path, content] of files) {
    mkdirSync(dirname(join(repoRoot, path)), { recursive: true });
    writeFileSync(join(repoRoot, path), content);
  }
  process.stdout.write(`Wrote ${files.size} generated documents.\n`);
}
