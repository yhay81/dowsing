---
description: "Every command and option"
---

# CLI commands

```bash
npx dowsing <command> [options]
```

## Common options

Available on most commands.

| Option                | Default       | Description                                                               |
| --------------------- | ------------- | ------------------------------------------------------------------------- |
| `--window <n>`        | `1000`        | Analysis window in change units — the repository's own clock              |
| `--since <date>`      | —             | Calendar window start — for date-anchored questions ("since the release") |
| `--until <date>`      | —             | End of the git window                                                     |
| `--complexity <type>` | `loc`         | Complexity proxy: `loc` \| `cyclomatic` \| `cognitive`                    |
| `--json`              | false         | Write JSON to stdout                                                      |
| `--config <path>`     | auto-detected | Config file (`dowsing.config.ts` / `.mts` / `.mjs` / `.js`)               |
| `--refresh`           | false         | Ignore the cache and re-analyse                                           |
| `--no-cache`          | —             | Neither read nor write the cache                                          |

Analysis results are cached in `.dowsing/cache`, keyed by HEAD, working-tree state, and the options above. A cache hit is announced on stderr. `.dowsing/` ignores itself, so it never shows up in your `git status`.

For a summary of this whole page — plus requirements, output shapes, exit codes, and caching — run `dowsing --help`.

---

## analyze

Analyses the workspace, writes `.dowsing/dowsing.json`, and prints a summary.

```bash
dowsing analyze [dir]
```

| Option               | Default                 | Description                                                    |
| -------------------- | ----------------------- | -------------------------------------------------------------- |
| `--top <n>`          | 10                      | Number of hotspots to display                                  |
| `--out <path>`       | `.dowsing/dowsing.json` | Output path                                                    |
| `--verify-churn [n]` | off                     | Verify change frequency of the top N files (default 20) by AST |
| `--min-degree <n>`   | 0.3                     | Minimum coupling degree (percentages like `30` also accepted)  |
| `--min-shared <n>`   | 5                       | Minimum shared commits for coupling                            |

With `--json` the report goes to stdout and no file is written.

---

## hotspots

Prints the most-changed files, ordered by change frequency, with size shown as a cost column. The legacy composite `score` survives only as a trailing continuity column — the rank(freq)×rank(size) formula [failed its own falsification harness](/metrics/validation) and is not the ordering.

```bash
dowsing hotspots [dir] --top 15
```

---

## coupling

Shows change coupling.

```bash
dowsing coupling [dir] --hidden
```

| Option             | Default | Description                                         |
| ------------------ | ------- | --------------------------------------------------- |
| `--hidden`         | false   | Only hidden coupling (co-change with no dependency) |
| `--files`          | false   | Also show file-level coupling                       |
| `--top <n>`        | 20      | Number of rows                                      |
| `--min-degree <n>` | 0.3     | Minimum degree                                      |
| `--min-shared <n>` | 5       | Minimum shared commits                              |

::: tip Lower the threshold to catch what you are missing
Two very active packages have a large denominator, which drags the degree down. `--min-degree 15` often surfaces real pairs.
:::

---

## why

Explains **why** two things change together.

```bash
dowsing why <a> <b>
```

Each target can be a package name, a file path, or a directory — resolved in that order (package name → exact path → prefix match).

| Option          | Default | Description                      |
| --------------- | ------- | -------------------------------- |
| `--cwd <path>`  | `.`     | Directory to analyse             |
| `--top <n>`     | 10      | Number of file pairs to show     |
| `--commits <n>` | 10      | Number of representative commits |

```bash
dowsing why @acme/admin-web @acme/customer-web
dowsing why packages/ui src/api --since "6 months ago"
```

---

## impact

Symbol-level blast radius of a file — read **before** you edit it.

```bash
dowsing impact <paths...>
dowsing impact src/core/config.ts --json
```

| Option         | Default | Description                                      |
| -------------- | ------- | ------------------------------------------------ |
| `--cwd <path>` | `.`     | Directory to analyse                             |
| `--top <n>`    | 20      | Export rows to display (JSON is always complete) |
| `--json`       | false   | Write JSON to stdout                             |

For each export of the file: how many files import that name, how many of those type-only (compile-time exposure only, no runtime blast), and which barrels re-export it onward. A file that re-exports a name via `export {x} from` also counts as an importer of that name — the two columns overlap, so never add them. Namespace importers (`import * as ns`, including `export * as ns from`) are counted separately as blanket references that may reach any export.

Exports with no static reference route are listed as "no static importer found" — deliberately not "unused": tsconfig path aliases, dynamic imports, `import x = require()`, and consumers outside the repository are invisible to static resolution, and the unresolved-import count is printed so the gap is visible.

This is the exposure **if** you change the file — an observation for deciding how to make a change, never a prediction of whether the file will change. It rescans the current sources on every run (no cache involved); run `dowsing analyze` first to add co-change context from the git history.

---

## health

Shows Code Health and the smell breakdown.

```bash
dowsing health [dir]
dowsing health --file src/foo.ts    # deductions for one file
```

| Option          | Default | Description                          |
| --------------- | ------- | ------------------------------------ |
| `--file <path>` | —       | Show the breakdown for one file only |
| `--top <n>`     | 10      | Number of rows                       |

---

## knowledge

Shows ownership and bus factor.

```bash
dowsing knowledge [dir] --top 15
```

Reports bus factor per package, the contributor list, and an off-boarding simulation showing what would be left unowned if the main developer left.

---

## report

Generates a self-contained single-file HTML report. It makes no external requests and the data is embedded, so you can share the file as-is.

```bash
dowsing report [dir] --out report.html
```

Because it is meant to be handed to someone else, email addresses in the report —
including the embedded JSON — are reduced to their local part. The full analysis
stays in `.dowsing/dowsing.json`.

---

## init

Appends a dowsing section to `AGENTS.md`, so that every agent working in this repository knows the tool exists — whatever host it runs on.

```bash
dowsing init
dowsing init --dry-run
```

| Option          | Default     | Description                             |
| --------------- | ----------- | --------------------------------------- |
| `--cwd <path>`  | `.`         | Target directory                        |
| `--file <path>` | `AGENTS.md` | File to append to                       |
| `--dry-run`     | false       | Print the section instead of writing it |

Running it again updates that section rather than adding a second one.

---

## check

Quality gate. Exits 1 on violation.

```bash
dowsing check [dir] --min-file-health 3
```

| Option                      | Description                         |
| --------------------------- | ----------------------------------- |
| `--min-file-health <n>`     | Floor for file health               |
| `--min-package-health <n>`  | Floor for package health            |
| `--max-hotspot <n>`         | Ceiling for hotspot score (0–1)     |
| `--min-bus-factor <n>`      | Floor for package bus factor        |
| `--max-hidden-coupling <n>` | Ceiling on hidden coupling count    |
| `--sarif <path>`            | Emit SARIF for GitHub Code Scanning |

::: tip It checks nothing by default
Only thresholds you name explicitly are enforced. Measure where you are first, then start from a level you can actually pass.
:::

---

## diff

Assesses the changes since a base: missed co-change twins, the risk of what was touched, and how complexity actually moved between the two revisions.

```bash
dowsing diff <base>
dowsing diff origin/main --markdown
```

| Option         | Default | Description                                  |
| -------------- | ------- | -------------------------------------------- |
| `--head <ref>` | `HEAD`  | Comparison target                            |
| `--cwd <path>` | `.`     | Directory to analyse                         |
| `--co-change`  | off     | Opt in to the missed co-change twin warnings |
| `--markdown`   | false   | Write PR-comment Markdown to stdout          |
| `--out <path>` | —       | Write the Markdown to a file                 |

**Missed co-change twins (opt-in).** With `--co-change` (or a `diff.coChange` block in the config), when the diff edits a file whose historical co-change partner (confidence ≥ 0.75, shared commits ≥ 8 by default) was left untouched, dowsing prints up to three warnings — each with the shared-commit counts and receipt commit hashes that make the claim checkable in thirty seconds, and a "no dependency edge" tag when the package-level coupling is hidden. Advisory only: silent when nothing is missed, never affecting the exit code; files deleted at head are never suggested; a pair that intentionally diverges goes in `diff.ignoreCoChangePairs` and is never flagged again.

They are off by default because the [pre-registered usefulness study failed](/metrics/validation): warned pairs received a corrective partner edit only ~1.26× more often than matched controls, short of the frozen 2× bar, and the original thresholds blew the noise budget (which is also why the defaults are now 0.75 / 8 — the noise-passing values). Each warning remains a true, checkable historical pattern — a question backed by receipts, never proof of a missed edit. **Before opting in, run [`dowsing backtest`](#backtest)** — the study's spread was wide (0.68× to 3.45× per repository), and the only ratio that matters is the one on your history.

**Measured complexity.** Every changed `.ts`/`.tsx` file is read at both revisions and re-parsed, so the delta is independent of who made the change. See [Measuring the effect](../guide/closing-the-loop).

---

## backtest

Measures the co-change warning's precision on **this repository's own history**, so the opt-in decision is made on your data, not on the 8-repository median.

```bash
dowsing backtest
dowsing backtest --min-confidence 0.6 --min-shared 5 --json
```

| Option                 | Default | Description                                    |
| ---------------------- | ------- | ---------------------------------------------- |
| `--replay <n>`         | 1000    | Change units to replay from the end of history |
| `--follow-up <n>`      | 20      | Follow-up window in change units               |
| `--min-confidence <n>` | 0.75    | Warning threshold override                     |
| `--min-shared <n>`     | 8       | Warning threshold override                     |

It replays your history through the exact selection logic `diff --co-change` uses: at each change unit it fires the warnings that would have been shown, then checks whether the same author edited the flagged partner within the follow-up window — against matched cold controls. The verdict is a heuristic (the study's per-repository bar: ratio ≥ 2 and precision ≥ 0.4, with at least 20 fire points); it recommends opting in only when your own history clears it. Simplifications vs the published study (no partner-liveness check; simplified control matching) are documented in the source and bias the result against the warning, not for it.

---

## Configuration file

Everything above can be fixed in `dowsing.config.ts` so that it does not have to be passed each time. **CLI flags win over the file**, which wins over the defaults.

```ts
import { defineConfig } from "dowsing";

export default defineConfig({
  window: 1000,
  complexity: "cognitive",
  coupling: { minDegree: 0.3, minShared: 5 },
  health: { thresholds: { cognitive: 15 }, weights: { "large-file": 1.5 } },
  check: { minFileHealth: 4, maxHiddenCoupling: 0 },
  diff: {
    coChange: { minConfidence: 0.6, minShared: 5, limit: 3 },
    // Pairs that intentionally diverge — never flagged again
    ignoreCoChangePairs: [["admin/src/api.ts", "customer/src/api.ts"]],
  },
});
```

Lookup order is `dowsing.config.ts` → `.mts` → `.mjs` → `.js`; `--config <path>` names one explicitly. TypeScript is read as-is (Node 22.18+ strips the types), so there is no build step.

An unknown key is an error, not a silently ignored line — a threshold you believe you set but which never took effect is worse than a startup failure.
