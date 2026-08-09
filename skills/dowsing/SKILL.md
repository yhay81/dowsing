---
name: dowsing
description: Use before declaring a code change complete in a TypeScript repo — it warns when a changed file's historical co-change twin was left untouched, with the commits as evidence. Also use when exploring an unfamiliar codebase's change structure — "what changes together here", "is this churn real", "what happens if this maintainer leaves" — or to measure whether a refactor actually reduced complexity.
---

# dowsing — behavioral code analysis

Tells you what only git history knows: which files change together **with no import
between them**, whether change frequency is real or rename noise, and what a change
actually did to complexity. It observes and measures; deciding and editing are your job.

## Using it

1. Check whether `dowsing` is installed (`command -v dowsing`). If not, `npx -y dowsing` works.
2. **`dowsing --help` is the source of truth** for commands, options, output shapes,
   exit codes, and caching behaviour. This skill deliberately contains no flags — they
   would go stale the moment the CLI changes. Do not write options from memory: read
   `dowsing --help`, and `dowsing <command> --help` for a specific command.
3. Every command supports `--json`. Read the data, not the formatted tables.
4. History-backed commands cache results in `.dowsing/cache`; with the same HEAD and
   options a repeat call is instant, and after a large change you pass `--refresh`.
   `dowsing impact` is the exception — it rescans the current sources on every run
   and takes no cache flags.

## Before editing a load-bearing file

Run `dowsing impact <file> --json`. It decomposes the file's blast radius by
export symbol: which name is imported by how many files, how many of those
type-only (compile-time exposure only), which barrels re-export it onward
(a re-exporting file also counts as an importer of that name — the counts
overlap, never sum them), and whether `import * as ns` importers may reach any
export. Use it to size a contract change before making it, and to check an
export's referencers before deleting it — but say "no static importer found",
never "unused": tsconfig aliases, dynamic imports, `import x = require()`, and
consumers outside the repo are invisible to it.
This is the exposure IF the file changes — never present it as a prediction
that the file will need changing.

## Before declaring a change complete

Run `dowsing diff <base>` on the branch for the **measured complexity delta**. Report
it even when it did not improve — "cognitive complexity went up by 12" is a valid
result, not a failure to hide.

With `--co-change` (opt-in — see below) the same run also lists `missedCoChanges`:
files that historically changed in the same commit as a file you edited — including
pairs no import connects, which grep and the module graph cannot show you — each with
the shared-commit count and receipt commit hashes.

- **These warnings are off by default, and for a measured reason.** The pre-registered
  usefulness study (docs/12 in the repo) found warned pairs receive a corrective
  partner edit only ~1.26× more often than matched controls — short of the frozen pass
  bar. So a warning is a question backed by history, never proof of a missed edit;
  do not present it as one.
- If the user opts in: open the partner file and decide whether the change implies one
  there; the receipts let you verify the claim. Intentionally diverging pairs go in
  `diff.ignoreCoChangePairs` — muted pairs never return. Capped at 3, never fails the
  build.

## Reading the numbers

- **The most-changed table is ordered by plain change frequency.** The legacy composite
  `score` column survives only for continuity: the rank(freq)×rank(size) formula failed
  the project's own falsification study and must not be presented as "where to fix for
  most payoff". Change frequency is an observation of the current window, not a forecast.
- **A complex file nobody touches is a poor refactoring target.** Do not propose a file
  whose commits are 0 on complexity alone.
- **Do not take churn at face value.** If `effectiveRatio` from churn verification is
  below 0.8, that frequency was inflated by renames, reformatting, or value bumps.
  Report "230 of 255 changes were substantive", not "changed 255 times".
- **Hidden coupling is a warning about fragility.** Repeated co-changes with no edge in
  the dependency graph mean fixing one side may break the other. `degree` is
  2·|A∩B| / (|A|+|B|); a low degree with many shared commits still matters — busy
  packages have large denominators. "They changed together 90 times" is not dismissible
  at 26%.
- Always pair a coupling report with `dowsing why`, so you can say **which files
  actually change together** and show the commits. An abstract warning is not actionable.
- **Never present health without its breakdown.** Use `health --file <path>` for which
  function costs how many points. If the gap to `locBaselineScore` is small, that health
  score is mostly file length in disguise — say no more than "this file is large".
- **Frame bus factor as risk, never as a judgement of a person.** Not "this person is a
  bottleneck" but "knowledge of this package is concentrated". **Never use it to
  evaluate an individual** — do not rank developers by name.
- Output carries `meta.git`: excluded commits (merge, bot, format-only) and the window.
  Report results with those conditions attached. If `meta.git.shallow` is true, churn,
  coupling, and the co-change warnings are all broken — ask for a full clone.

## Where the numbers come from

Every formula, threshold, and weight is published at <https://dowsing.yhay81.com/metrics/>,
with the validation data — including the negative results that demoted the composite
score — at <https://dowsing.yhay81.com/metrics/validation>. When asked what a number
means, answer from there. Say plainly that **the thresholds are hypotheses** and are
meant to be calibrated per project.
