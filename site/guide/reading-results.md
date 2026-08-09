---
description: "How to interpret the numbers, and what to ignore"
---

# Reading the results

How to read the numbers — and, just as important, **what to ignore**.

## The most-changed table

::: warning The composite score was demoted after failing its own harness
The `rank(freq) × rank(size)` score lost to plain churn on budget-efficiency in the
[falsification run](/metrics/validation). The CLI table orders by change
frequency with size as a cost column; the score remains in the JSON and as a
trailing column for continuity. Read it as history, not as advice.
:::

The table is ordered by **plain change frequency**. Every other column is one decomposed observation — a count, a share, or a median with units. dowsing does not combine them; judging them is your job, or your agent's.

| Column    | What it is                                                                   | Reads as                                                          |
| --------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `commits` | changes in the window, after the exclusions below                            | the ordering key — how often you actually deal with this file     |
| `slices`  | of the window's commit sequence cut into ten equal slices, how many touch it | 10/10 = it never settles; 1–2/10 with many commits = one burst    |
| `rec`     | change units since the last touch (0 = the newest commit)                    | recency on the repository's own clock, not the calendar           |
| `co-med`  | median count of other files in the same commit                               | high vs the repo median (≈1) = editing it drags other files along |
| `deps`    | files that import it                                                         | static exposure **if** it changes                                 |
| `loc`     | effective lines                                                              | the cost of working on it — a cost column, never a multiplier     |
| `score`   | the legacy composite `rank(freq) × rank(size)`                               | continuity only; not the ordering, and not advice                 |

These are **observations of the current window, not stable traits** — the entanglement tail follows whatever subsystem is under construction right now. Measured as standalone predictors of future rework, none of them beats plain churn ([the numbers](/metrics/validation)); dowsing presents them as evidence to weigh, not forecasts.

::: tip A complex file nobody touches is a poor refactoring target
A file with no commits in the window scores 0 and does not surface, however complex it is. That is deliberate: cleaning up something that works and that nobody touches buys you nothing.
:::

The trailing score is a percentile product **within this repository** — 0.9 means "top decile here", not "dangerous", and it is not comparable across repositories. The intrinsic-time columns (`slices`, `rec`, `co-med`) are designed to be comparable across repositories, because they use the repo's own commit sequence as the clock.

## Test files in the top ranks are normal

On real data, test files show up high. That is not a bug. Maintaining tests is real cost, and a test that breaks and gets fixed constantly is a genuine problem.

If you only want production code, filter the results.

## Coupling degree

```
degree(A,B) = 2·|A∩B| / (|A|+|B|)
```

**A low degree with a high co-change count still matters.** For two very active packages the denominator — their total number of changes — is large, which pushes the degree down.

| Pair  | Degree | Co-changes | Reading                                                                     |
| ----- | ------ | ---------- | --------------------------------------------------------------------------- |
| A ↔ B | 26%    | 90         | Below the 30% default, but **90 shared commits is not something to ignore** |

If nothing appears at the default threshold, lower it.

```bash
dowsing coupling --hidden --min-degree 15
```

## Hidden coupling has two faces

`kind: "hidden"` only means "these change together and there is no edge between them in the dependency graph". **Whether that is a problem depends entirely on what is behind it.** Two real examples.

### A real problem: duplicated code

```
@acme/admin-web ↔ @acme/customer-web   33%, 91 times
  src/lib/server-api.ts ↔ src/lib/server-api.ts   13
  src/app/(authed)/page.tsx ↔ same path            15
```

Identically named files on both sides, with the same edit copied by hand. A candidate for extraction into a shared package.

### Not a problem: a deliberate protocol

```
@acme/api-contract ↔ @acme/audit-event-names   25%, 49 times
  openapi.json ↔ audit-event-names/src/index.ts   34
```

This was the convention "when you add an API, add its audit event name" — reasonable by design. Nothing to fix.

::: warning Always look at what is behind it
Do not conclude "they are coupled, so fix it" without running `dowsing why <a> <b>`. Numerically, those two examples are the same "hidden coupling".
:::

## Co-change twin warnings are questions, not instructions

`dowsing diff <base> --co-change` warns when a file you changed has a historical co-change partner that was left untouched. The warnings are off by default — opt in with the flag, or a `diff.coChange` block in the config:

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30
```

How to read it:

- **Every part of the claim is checkable.** "Together in 41/45 recent changes" is a count over the analysis window, and the receipt commits let you verify it in thirty seconds. "No dependency edge" means the package-level coupling is hidden — nothing but history connects the two.
- **It is not a defect report — and that is measured, not modesty.** The partner may genuinely not need changing. Open it, decide, move on. The pre-registered usefulness study found warned pairs received a corrective partner edit only about 1.26× as often as matched controls, short of the frozen pass bar of 2× and ≥ 40% ([the numbers](/metrics/validation)) — which is why the warnings ship opt-in, and why one must never be cited as proof of a missed edit by itself.
- **Silence is the default.** At most three warnings per run, nothing when nothing is missed, and the exit code is never affected. A pair that intentionally diverges goes in `diff.ignoreCoChangePairs` and never returns.

## Symbol impact: exposure, not likelihood

`dowsing impact <file>` reports, per export, how many files import that name and how many of those are type-only. Three reading rules:

- **Never sum the columns.** A barrel that re-exports a name also counts as an importer of it — `importers` and `re-exported by` overlap.
- **"No static importer found" does not mean unused.** tsconfig path aliases, dynamic imports, `import x = require()`, and consumers outside the repository are all invisible to static resolution; the run prints the repo-wide unresolved-import count so the gap is visible. `import * as ns` importers are counted separately as blanket references that may reach any export.
- **It is the exposure if the file changes — never a likelihood that it will.** Measured directly: high blast radius does not predict future edits ([the numbers](/metrics/validation)); deep type contracts are the stable part of a codebase. Cross it with the change-frequency columns yourself, and keep the two judgements separate.

## Code Health and the LoC baseline

Every health score is printed next to **the score you would get from lines of code alone**.

| File                | Health | LoC baseline | Reading                                                     |
| ------------------- | ------ | ------------ | ----------------------------------------------------------- |
| `env-guard.ts`      | 4.9    | 10.0         | **Short but dense.** Counting lines would miss it.          |
| `big-but-simple.ts` | 8.0    | 8.0          | No gap — the health score is just saying "this file is big" |

When the gap is small, that health score is **file length in disguise**. Do not read more into it than "this file is large".

## Every threshold is a hypothesis

| Threshold               | Default | Source          |
| ----------------------- | ------- | --------------- |
| Cyclomatic warning      | 10      | McCabe / ESLint |
| Cognitive warning       | 15      | SonarSource     |
| Minimum coupling degree | 30%     | Code Maat       |
| Minor contributor       | < 5%    | Bird et al.     |

Each has a basis in the literature, but **none of them is guaranteed to fit your repository**. All are configurable. Measure where you are, then calibrate. See [Why these metrics](../metrics/foundations) for where each number comes from.

## Bus factor is about risk, not people

Bus factor 1 does not mean "this person is a bottleneck". It means **the knowledge of this package sits with one person, and if they leave, it becomes unmaintainable**.

::: danger Do not use it to evaluate individuals
Ranking developers by these numbers is explicitly discouraged. This is an indicator for a team to understand structural risk. Tornhill gives the same warning.
:::

The calculation also depends on `.mailmap` merging identities and on bot commits being excluded. If one person commits under several addresses, dowsing will **overestimate** the bus factor — the package will look safer than it is.

## What has been excluded

Every run reports what it removed.

```
excluded: 6 merge, 0 bot, 1 format-only, 0 ignore-revs (51 large changesets flagged)
```

| Kind                          | Why                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------- |
| Merge commits                 | They carry no change of their own                                               |
| Bot commits                   | dependabot and friends distort ownership                                        |
| Format-only                   | Whitespace-only edits inflate churn                                             |
| ignore-revs                   | Honours `.git-blame-ignore-revs`                                                |
| Large changesets (> 50 files) | Tangled commits fabricate coupling — excluded from coupling only, kept in churn |

Generated code (`generated/`, `*.gen.ts`) and lockfiles are out of scope by default.

## Next

- [Every formula](../metrics/) — the definitions in full
- [Trusting the data](../metrics/data-quality) — why these exclusions exist
