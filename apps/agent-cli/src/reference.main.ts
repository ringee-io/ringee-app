import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formattedCliReference, REFERENCE_PATH } from "./reference.js";

/** `pnpm docs:generate` (or `--check`) for the CLI reference (DP-206). */
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const content = formattedCliReference(repoRoot);
const target = join(repoRoot, REFERENCE_PATH);

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(target, "utf8");
  } catch {
    current = "";
  }
  if (current !== content) {
    process.stderr.write(
      `${REFERENCE_PATH} is stale. Run: pnpm docs:generate\n`,
    );
    process.exit(1);
  }
  process.stdout.write("The CLI reference is fresh.\n");
} else {
  writeFileSync(target, content);
  process.stdout.write(`Wrote ${REFERENCE_PATH}.\n`);
}
