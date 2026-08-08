import { mkdir, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";

/** The directory dowsing writes into, inside the repository being analysed. */
export const OUTPUT_DIR = ".dowsing";

/** The `.dowsing` ancestor of `dir`, or null when the path is somewhere else. */
function outputRootOf(dir: string): string | null {
  const segments = dir.split(sep);
  const index = segments.lastIndexOf(OUTPUT_DIR);
  return index === -1 ? null : segments.slice(0, index + 1).join(sep);
}

/**
 * Create an output directory, and make `.dowsing/` ignore itself.
 *
 * dowsing writes into someone else's repository. Without this, the first run
 * leaves an untracked `.dowsing/` sitting in their `git status` — noise at
 * best, and a multi-megabyte cache committed by a `git add .` at worst. A
 * self-ignoring `.gitignore` costs the user nothing and needs no setup step.
 *
 * Only the directory we own gets one: when `--out` points somewhere else, that
 * is the user's own path and we leave it alone.
 */
export async function ensureOutputDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });

  const root = outputRootOf(dir);
  if (root === null) return;
  try {
    // `wx` so an existing file — the user may have edited it — is never clobbered.
    await writeFile(join(root, ".gitignore"), "*\n", { flag: "wx" });
  } catch {
    // Already present, or the filesystem is read-only. Neither is worth
    // failing an analysis over.
  }
}
