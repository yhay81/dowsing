---
description: "From npx dowsing analyze to drilling into what it found"
---

# Quick start

## What you need

- **Node.js 22 or newer**
- **A repository with git history** — that is where change frequency comes from
- A TypeScript codebase (monorepo or a single package, both work)

::: warning It does not work on a shallow clone
With `git clone --depth 1`, or the default settings of most CI systems, the history is truncated and change frequency, hotspots, and coupling are all wrong. dowsing detects this and warns, but the numbers are not trustworthy. In CI, set `fetch-depth: 0`.
:::

## Run it

Nothing to install.

```bash
npx dowsing analyze
```

Within seconds you get something like this — about 7 seconds for a monorepo of 2,238 files and 3,920 commits.

```
  Discovering workspace... 40 packages (pnpm)
  Reading git history (last 1000 change units)... 3920 commits
    excluded: 6 merge, 0 bot, 1 format-only, 0 ignore-revs
  Parsing AST (oxc)... 2238 files
  Building package graph... 40 packages, 168 edges
  Computing change coupling... 500 file pairs, 25 package pairs (1 hidden)

⚠ Most-changed files (complexity=loc):
┌───┬─────────────────────────────┬─────────┬────────┬─────┬────────┬──────┬─────┬───────┬───────────┐
│ # │ file                        │ commits │ slices │ rec │ co-med │ deps │ loc │ score │ package   │
├───┼─────────────────────────────┼─────────┼────────┼─────┼────────┼──────┼─────┼───────┼───────────┤
│ 1 │ services/api/src/runtime.ts │     255 │  10/10 │   0 │      3 │   12 │ 857 │ 0.999 │ @acme/api │
└───┴─────────────────────────────┴─────────┴────────┴─────┴────────┴──────┴─────┴───────┴───────────┘
  ordered by change frequency; loc is a cost, not a multiplier — dowsing.yhay81.com/metrics/validation

📌 Top findings (where to look first):
  🔥 services/api/src/runtime.ts — Changed often and complex (255 commits, 857 LoC)
  🔗 @acme/admin-web ↔ @acme/customer-web — Changed together 91 times with no dependency between them (degree 33%)
```

The table is **ordered by plain change frequency** — the columns after it (`slices` = chronicity, `rec` = recency in change units, `co-med` = other files dragged into the median commit, `deps` = importers, `loc` = size as a cost) are separate observations for you to judge. The trailing `score` is the legacy composite, kept only for continuity: it [failed its own falsification harness](../metrics/validation) and is not the ordering.

The full result is also written to `.dowsing/dowsing.json`.

::: tip Why it prints what it excluded
Every run states that merge, bot, and format-only commits were removed. Excluding them silently would let you read the output as "everything, analysed" — and a number you cannot tell the scope of is not a number you can act on.
:::

## Dig into what it found

### Why do these change together?

When hidden coupling shows up, look at what is actually behind it.

```bash
npx dowsing why @acme/admin-web @acme/customer-web
```

```
■ File pairs that change together most
  src/lib/server-api.ts        ↔  src/lib/server-api.ts          13
  src/app/(authed)/page.tsx    ↔  src/app/(authed)/page.tsx      15

■ Representative commits (newest first)
  c23db79c 2026-07-09 add re-login prompt on session expiry to both web apps [A:3 B:6 files]
```

Identically named files on both sides, changed by hand in lockstep. A candidate for extraction into a shared package.

### Is that change frequency real?

```bash
npx dowsing analyze --verify-churn
```

It compares ASTs to separate real edits from renames and reformatting.

```
🔍 Churn verification (AST comparison, top 20 files):
  513 of 568 revisions were structural changes (55 inflated: 12 rename-only / 35 formatting-only / 8 identical (moved, etc.))
  ⚠ customer-detail-panel.tsx: 42% of its churn changes no code structure
```

This runs `git show` per revision, so it is opt-in and limited to the top N files.

### What does this file expose, if I change it?

Before editing a load-bearing file, ask which of its exports actually carry the reach.

```bash
npx dowsing impact src/core/config.ts
```

```
src/core/config.ts (@acme/core)
  file blast radius: 12 direct dependents (9 type-only), 38 transitive
┌───────────────┬───────┬───────────┬───────────┬────────────────┐
│ export        │ kind  │ importers │ type-only │ re-exported by │
├───────────────┼───────┼───────────┼───────────┼────────────────┤
│ defineConfig  │ value │         9 │         6 │              1 │
│ DowsingConfig │ type  │         7 │         7 │              1 │
└───────────────┴───────┴───────────┴───────────┴────────────────┘
  no static importer found for: loadLegacyConfig (aliases, dynamic imports, `import x = require()`, and external consumers are invisible here)
```

Type-only importers are compile-time exposure with no runtime blast. "No static importer found" is deliberately not "unused" — static resolution cannot see everything, and the run prints its own blind spots. This is the exposure **if** you change the file, not a prediction that you will. See [Reading the results](./reading-results) for how to read the columns.

### Why is this file complex?

```bash
npx dowsing health --file src/foo.ts
```

```
  health: 4.9 / 10  (lines-of-code baseline: 10.0)
  deductions from 10.0:
    -3.00 high cognitive complexity (50 > threshold 15, severity 1.00)
         → validateConfig (cognitive=50, L3)
    -2.13 complex function (27 > threshold 10, severity 0.85)
         → validateConfig (cyclomatic=27, L3)
```

The LoC baseline is 10.0 but health is 4.9 — a short but dense file. A metric that only counts lines would miss it entirely.

### Where is the knowledge concentrated?

```bash
npx dowsing knowledge
```

Bus factor per package, plus what would be left unowned if the main developer left.

## Use it from an agent

There is nothing to register. An agent runs the CLI, and one command tells it everything about the interface.

```bash
npx dowsing --help
```

Install the optional Agent Skill so your agent knows when to reach for it and how to read the numbers:

```bash
gh skill install yhay81/dowsing dowsing --agent claude-code --scope user
```

From then on the agent can check its own work — `dowsing impact` before editing a load-bearing file, `dowsing diff` before declaring a change complete — and answer "what usually changes together with this?" with the commits to back it. See [Coding agents](./agents).

## Check a change before you call it done

```bash
npx dowsing diff origin/main --co-change
```

Two things come back. First — with `--co-change`, which is off by default — if a file you changed has a historical co-change partner that was left untouched, dowsing says so, with the receipt commits:

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30
```

It may not need changing — the warning is a question backed by history, not an instruction. At most three per run, silent when nothing is missed, and it never fails the build. The warnings are opt-in because dowsing's own pre-registered study found warned pairs received a corrective partner edit only about 1.26× as often as matched controls, short of the frozen pass bar of 2× and ≥ 40% ([the numbers](../metrics/validation)). Second, every changed file is re-measured at both revisions:

```
📉 Measured complexity (base → head):
  cognitive -41 / cyclomatic -22 / LoC -111
```

It does not matter who made the change — you, an agent, or a PR in CI. See [Measuring the effect](./closing-the-loop).

## Next

- [Reading the results](./reading-results) — how to interpret the numbers, and what to ignore
- [CLI reference](../reference/cli) — every command and option
- [CI integration](./ci) — quality gates and PR comments
