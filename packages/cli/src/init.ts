import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import pc from "picocolors";
import { READING_URL } from "./core/index.js";

/**
 * `dowsing init` — tell the agents that work in this repository that dowsing exists.
 *
 * A Skill is installed by a user into their own host, so it only ever reaches
 * people who **already know about dowsing**. `AGENTS.md` travels with the
 * repository instead, and is read by **every agent, on every host**, that works
 * in it — including a new joiner's agent and agents running in CI.
 *
 * That makes this the channel worth widening, and it should cost one command.
 */

/** The block we append. Also used to detect whether it is already present. */
const MARKER = "<!-- dowsing -->";

function block(): string {
  return `${MARKER}
## Working in this repository with dowsing

**dowsing** reads this repository's git history through an AST lens: what a file's
exports expose before you edit, whether churn is real, what changes together, and
what a change actually did to complexity.

\`\`\`bash
npx -y dowsing impact <file>       # symbol-level blast radius, before you edit
npx -y dowsing diff origin/main    # measured complexity delta (+ opt-in co-change twins via --co-change)
npx -y dowsing coupling --hidden   # packages that change together with no dependency
npx -y dowsing why <a> <b>         # why they change together, down to file pairs
npx -y dowsing hotspots --json     # most-changed files, ordered by change frequency
\`\`\`

- Co-change twin warnings are opt-in (\`--co-change\`) and are questions backed by
  history, never proof of a missed edit — the pre-registered study behind that
  framing is published in the repo's docs/12. Intentionally diverging pairs go in
  \`diff.ignoreCoChangePairs\` in \`dowsing.config.ts\` and are never flagged again.
- \`npx -y dowsing --help\` is the source of truth for commands and options. Read it
  rather than writing flags from memory.
- **Do not propose a file nobody touches as a refactoring target** on complexity alone.
- dowsing does not edit code. You do; then \`dowsing diff\` measures whether it helped.
- How to read the numbers: ${READING_URL}
${MARKER}`;
}

export interface InitCommandOptions {
  cwd?: string;
  /** Print the content instead of writing it. */
  dryRun?: boolean;
  /** File to append to (default: AGENTS.md). */
  file?: string;
}

export async function runInit(opts: InitCommandOptions): Promise<void> {
  const dir = opts.cwd ?? ".";
  const target = resolve(dir, opts.file ?? "AGENTS.md");
  const snippet = block();

  if (opts.dryRun === true) {
    process.stdout.write(`${snippet}\n`);
    return;
  }

  let existing = "";
  try {
    existing = await readFile(target, "utf8");
  } catch {
    // Create it if absent
  }

  if (existing.includes(MARKER)) {
    // Idempotent: replace the existing block with the current content
    const start = existing.indexOf(MARKER);
    const end = existing.indexOf(MARKER, start + MARKER.length);
    if (end === -1) {
      // One marker but no closing one: the block was edited or truncated. We
      // cannot tell where it was meant to stop, and guessing would eat whatever
      // the user wrote after it. Say so instead of reporting success — the
      // previous behaviour printed "already up to date" and changed nothing.
      throw new Error(
        `${target} has an unterminated dowsing section: found ${MARKER} without a closing one.\n` +
          "Remove the stray marker (or the whole section) and run init again.",
      );
    }
    const updated =
      existing.slice(0, start) + snippet + existing.slice(end + MARKER.length);
    if (updated === existing) {
      console.log(pc.dim(`${target} is already up to date`));
      return;
    }
    await writeFile(target, updated);
    console.log(pc.green(`✓ updated the dowsing section in ${target}`));
    return;
  }

  const separator = existing === "" || existing.endsWith("\n\n") ? "" : "\n";
  await writeFile(target, `${existing}${separator}${snippet}\n`);
  console.log(
    pc.green(
      existing === ""
        ? `✓ created ${target}`
        : `✓ appended a dowsing section to ${target}`,
    ),
  );
  console.log(
    pc.dim(
      "  Every agent that works in this repository reads this, whatever the host.\n" +
        "  Feel free to edit it — a later init only updates the dowsing section.",
    ),
  );
}
