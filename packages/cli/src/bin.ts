#!/usr/bin/env node
import { Command } from "commander";
import pc from "picocolors";
import { runAnalyze, runCoupling, runHotspots, runReport } from "./analyze.js";
import { TOOL_VERSION } from "./version.js";
import { runWhy } from "./why.js";
import { runHealth, runKnowledge } from "./knowledge.js";
import { runCheck, runDiff } from "./ci.js";
import { runImpact } from "./impact.js";
import { runBacktestCommand } from "./backtest.js";
import { AGENT_NOTES } from "./agent-help.js";
import { runInit } from "./init.js";

const program = new Command();

program
  .name("dowsing")
  .description(
    "Behavioral code analysis for TypeScript monorepos — hotspot / coupling / risk",
  )
  .version(TOOL_VERSION)
  // An agent reaches for `--help`, so rather than inventing a dedicated flag we
  // make sure everything it needs is already there (see agent-help.ts).
  .addHelpText("after", AGENT_NOTES);

const sinceOption = [
  "--since <date>",
  "Calendar window start (switches off the default last-N-commits window)",
] as const;
const untilOption = ["--until <date>", "Calendar window end"] as const;
const windowOption = [
  "--window <n>",
  "Analysis window in change units (default: 1000; the repository's own clock)",
] as const;
const complexityOption = [
  "--complexity <type>",
  "Complexity proxy: loc|cyclomatic|cognitive (default: loc)",
] as const;
const minDegreeOption = [
  "--min-degree <n>",
  "Minimum coupling degree (0-1, or a percentage. Default: 0.3)",
] as const;
const minSharedOption = [
  "--min-shared <n>",
  "Minimum shared commits for coupling (default: 5)",
] as const;
const verifyChurnOption = [
  "--verify-churn [n]",
  "Verify the churn of the top N hotspots by AST comparison, separating structural edits from renames, reformatting, and value-only bumps such as version strings (default: 20)",
] as const;
const calibrateOption = [
  "--calibrate [percentile]",
  "Derive health thresholds from this repository's own distribution (default: 95). Note that this turns an absolute score into a relative one",
] as const;
const configOption = [
  "--config <path>",
  "Config file (searches dowsing.config.ts / .mts / .mjs / .js when omitted)",
] as const;
const noCacheOption = [
  "--no-cache",
  "Do not use the analysis cache (.dowsing/cache)",
] as const;
const refreshOption = [
  "--refresh",
  "Ignore the cache, re-analyse, and overwrite it",
] as const;

program
  .command("analyze")
  .description("Analyse the workspace, write dowsing.json, and print a summary")
  .argument("[dir]", "Directory to analyse", ".")
  .option(...windowOption)
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option(...minDegreeOption)
  .option(...minSharedOption)
  .option(...calibrateOption)
  .option(...verifyChurnOption)
  .option("--top <n>", "Number of hotspots to display", "10")
  .option(
    "--out <path>",
    "Where to write dowsing.json (default: .dowsing/dowsing.json)",
  )
  .option("--json", "Write dowsing.json to stdout (no file is written)", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .action(runAnalyze);

program
  .command("hotspots")
  .description("Print just the hotspot ranking")
  .argument("[dir]", "Directory to analyse", ".")
  .option(...windowOption)
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option(...verifyChurnOption)
  .option("--top <n>", "Number of rows to display", "15")
  .option("--json", "Write JSON to stdout", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .action(runHotspots);

program
  .command("coupling")
  .description(
    "Show change coupling (--hidden keeps only pairs with no dependency between them)",
  )
  .argument("[dir]", "Directory to analyse", ".")
  .option(...windowOption)
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option(...minDegreeOption)
  .option(...minSharedOption)
  .option("--top <n>", "Number of rows to display", "20")
  .option("--hidden", "Show hidden coupling only", false)
  .option("--files", "Also show file-level coupling", false)
  .option("--json", "Write JSON to stdout", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .addHelpText(
    "after",
    `
Examples:
  $ dowsing coupling --hidden                   # co-changes with no dependency
  $ dowsing coupling --hidden --min-degree 15   # lower the threshold to catch more`,
  )
  .action(runCoupling);

program
  .command("knowledge")
  .description(
    "Show ownership and bus factor — where knowledge is concentrated, per package",
  )
  .argument("[dir]", "Directory to analyse", ".")
  .option(...windowOption)
  .option(...sinceOption)
  .option(...untilOption)
  .option("--top <n>", "Number of rows to display", "15")
  .option("--json", "Write JSON to stdout", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .action(runKnowledge);

program
  .command("health")
  .description(
    "Show Code Health and its smell breakdown (every formula, threshold, and weight is published)",
  )
  .argument("[dir]", "Directory to analyse", ".")
  .option(...windowOption)
  .option(...sinceOption)
  .option(...calibrateOption)
  .option("--top <n>", "Number of rows to display", "10")
  .option("--file <path>", "Show the breakdown for a single file")
  .option("--json", "Write JSON to stdout", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .addHelpText(
    "after",
    `
Examples:
  $ dowsing health                     # per package, plus the worst files
  $ dowsing health --file src/foo.ts   # full deduction breakdown for one file`,
  )
  .action(runHealth);

program
  .command("why")
  .description(
    "Explain WHY two targets change together — the file pairs and representative commits",
  )
  .argument("<a>", "Package name, file path, or directory")
  .argument("<b>", "Package name, file path, or directory")
  .option("--cwd <path>", "Directory to analyse", ".")
  .option(...windowOption)
  .option(...sinceOption)
  .option(...untilOption)
  .option("--top <n>", "Number of file pairs to display", "10")
  .option("--commits <n>", "Number of representative commits to display", "10")
  .option("--json", "Write JSON to stdout", false)
  .addHelpText(
    "after",
    `
Examples:
  $ dowsing why @acme/admin-web @acme/customer-web
  $ dowsing why packages/ui src/api --since "6 months ago"`,
  )
  .action(runWhy);

program
  .command("impact")
  .description(
    "Symbol-level blast radius of a file: which export carries the reach, before you edit it",
  )
  .argument("<paths...>", "File path(s) to inspect")
  .option("--cwd <path>", "Directory to analyse", ".")
  .option(
    "--top <n>",
    "Number of export rows to display (JSON is always complete)",
    "20",
  )
  .option("--json", "Write JSON to stdout", false)
  .addHelpText(
    "after",
    `
For each export of the file: how many files import that name (and how many of
those type-only, i.e. compile-time exposure only), which barrels re-export it
(a re-exporting file also counts as an importer of that name — the two columns
overlap, do not add them), plus namespace (import * as ns) importers that may
reach any export. This is the exposure IF you change the file — an
observation, not a prediction of whether it will be changed. Resolution is
static: tsconfig path aliases, dynamic imports, and \`import x = require()\`
are not followed, and the unresolved count is printed.

Run \`dowsing analyze\` first to add co-change context (which files usually
change together with this one) from the cached report.

Examples:
  $ dowsing impact src/core/config.ts
  $ dowsing impact packages/ui/src/index.ts --json`,
  )
  .action(runImpact);

program
  .command("backtest")
  .description(
    "Measure the co-change warning's precision on THIS repository's history, before you opt in",
  )
  .argument("[dir]", "Directory to analyse", ".")
  .option(
    "--replay <n>",
    "Change units to replay from the end of history",
    "1000",
  )
  .option("--follow-up <n>", "Follow-up window in change units", "20")
  .option("--min-confidence <n>", "Warning threshold override (default 0.75)")
  .option("--min-shared <n>", "Warning threshold override (default 8)")
  .option(...windowOption)
  .option(...sinceOption)
  .option(...untilOption)
  .option("--json", "Write JSON to stdout", false)
  .option(...configOption)
  .addHelpText(
    "after",
    `
Replays your history through the exact warning-selection logic dowsing diff
--co-change uses: at each change unit, fires the warnings that would have
been shown, then checks whether the same author edited the flagged partner
file within the follow-up window — against matched cold controls.

The pre-registered 8-repository study failed its bar at a median ratio of
1.26x (docs/12), but the spread was wide (0.68x to 3.45x). This command
answers the only question that matters for opting in: what is the ratio HERE?

Examples:
  $ dowsing backtest
  $ dowsing backtest --min-confidence 0.6 --min-shared 5 --json`,
  )
  .action(runBacktestCommand);

program
  .command("report")
  .description("Generate a single self-contained HTML report you can share")
  .argument("[dir]", "Directory to analyse", ".")
  .option(...windowOption)
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option("--out <path>", "Output path (default: .dowsing/report.html)")
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .action(runReport);

program
  .command("init")
  .description(
    "Append a dowsing section to AGENTS.md, for the agents that work in this repository",
  )
  .option("--cwd <path>", "Target directory", ".")
  .option("--file <path>", "File to append to (default: AGENTS.md)")
  .option(
    "--dry-run",
    "Print what would be written instead of writing it",
    false,
  )
  .addHelpText(
    "after",
    `
A Skill only reaches the host of someone who already knows about dowsing.
AGENTS.md travels with the repository instead, and is read by every agent that
works in it, whatever the host.

Running it again updates the dowsing section rather than adding a second one.

Examples:
  $ dowsing init
  $ dowsing init --dry-run       # see what it would write first
  $ dowsing init --file CLAUDE.md`,
  )
  .action(runInit);

program
  .command("check")
  .description(
    "Quality gate for CI. Exits non-zero when a threshold you named is violated",
  )
  .argument("[dir]", "Directory to analyse", ".")
  .option(...windowOption)
  .option(...sinceOption)
  .option(...complexityOption)
  .option("--min-file-health <n>", "Floor for file health")
  .option("--min-package-health <n>", "Floor for package health")
  .option("--max-hotspot <n>", "Ceiling for hotspot score (0-1)")
  .option("--min-bus-factor <n>", "Floor for package bus factor")
  .option(
    "--max-hidden-coupling <n>",
    "Ceiling on the number of hidden couplings",
  )
  .option("--sarif <path>", "Write SARIF (for GitHub Code Scanning)")
  .option("--json", "Write JSON to stdout", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .addHelpText(
    "after",
    `
Nothing is checked by default — only thresholds you name explicitly. When
adopting this, measure where you are first, then start from a level you can
actually pass and tighten it as things improve.

Examples:
  $ dowsing check --min-file-health 3
  $ dowsing check --min-bus-factor 2 --sarif dowsing.sarif`,
  )
  .action(runCheck);

program
  .command("diff")
  .description(
    "Assess the changes since base (for PRs): missed co-change twins, the risk of what was touched, and how complexity actually moved",
  )
  .argument(
    "<base>",
    "Base to compare against (branch, commit, origin/main, …)",
  )
  .option("--cwd <path>", "Directory to analyse", ".")
  .option("--head <ref>", "Comparison target (default: HEAD)")
  .option(
    "--co-change",
    "Opt in to missed co-change twin warnings (default off — the pre-registered usefulness study failed; see docs/12)",
    false,
  )
  .option(...windowOption)
  .option(...sinceOption)
  .option("--markdown", "Write PR-comment Markdown to stdout", false)
  .option("--out <path>", "Write the Markdown to a file")
  .option("--json", "Write JSON to stdout", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .addHelpText(
    "after",
    `
missedCoChanges (opt-in via --co-change or diff.coChange in dowsing.config.ts)
lists up to 3 files that historically changed in the same commit as a file
this diff touches but were left untouched — including pairs with no import
between them — each with its shared-commit count and receipt commit hashes.
Advisory only: it never affects the exit code, and it is silent when nothing
is missed. It is OFF by default because the pre-registered usefulness study
came back negative: across 8 repositories, warned pairs received a corrective
partner edit only ~1.26x more often than matched controls (docs/12 has the
full numbers). The warnings remain available as historical facts you can
check — questions, not instructions. Intentionally diverging pairs go in
diff.ignoreCoChangePairs and are never flagged again.

Complexity is re-measured at both base and head, so it does not matter who made
the change. The point is to show whether a refactor helped as a measurement
rather than a prediction.

Examples:
  $ dowsing diff origin/main
  $ dowsing diff origin/main --markdown        # for a PR comment`,
  )
  .action(runDiff);

// For expected failures (a malformed config file, say) the message already says
// what to fix. A stack trace only adds noise for both humans and agents, so
// report those in one line and let the exit code carry the rest.
try {
  await program.parseAsync();
} catch (error) {
  console.error(pc.red(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
