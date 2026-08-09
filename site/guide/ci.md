---
description: "Quality gates, PR comments, and Code Scanning"
---

# CI integration

## First: `fetch-depth: 0`

::: danger Forget this and everything breaks
dowsing computes change frequency from git history. CI checkouts are shallow by default, so you have to ask for the full history explicitly. dowsing warns when it detects a shallow clone, but the numbers it prints are not trustworthy.
:::

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
```

dowsing reads only your git history and your TypeScript sources. It does **not** need the repository's `node_modules`, so you can skip the install step entirely.

## Quality gate

```bash
dowsing check --min-file-health 3
```

Exits with code 1 if anything is in violation.

### By default it checks nothing

Only the thresholds you name explicitly are enforced.

```bash
dowsing check          # → checks nothing, always succeeds
```

That is deliberate. **A gate that turns the repository red on day one does not get fixed — it gets disabled.** Measure where you are, start at a level that passes today, and tighten as things improve.

### Available thresholds

| Option                      | Meaning                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `--min-file-health <n>`     | Floor for file health                                                                                               |
| `--min-package-health <n>`  | Floor for package health                                                                                            |
| `--max-hotspot <n>`         | Ceiling for the legacy composite hotspot score (0–1) — a [demoted metric](/metrics/validation), kept for continuity |
| `--min-bus-factor <n>`      | Floor for package bus factor                                                                                        |
| `--max-hidden-coupling <n>` | Ceiling on hidden coupling count                                                                                    |

Violations come with the reason attached.

```
✗ 1 violation (1 rule checked)
┌─────────────────┬──────────────────────────┬────────┬───────────┐
│ rule            │ target                   │ actual │ threshold │
├─────────────────┼──────────────────────────┼────────┼───────────┤
│ min-file-health │ src/ast/metrics.ts       │    4.5 │         5 │
└─────────────────┴──────────────────────────┴────────┴───────────┘
```

## Risk assessment for a PR

```bash
dowsing diff origin/main --co-change --markdown
```

Reports, in Markdown, **what kind of risky ground the PR stepped on — and, when you opt in with `--co-change`, what it may have left untouched**. With the flag (or a `diff.coChange` block in `dowsing.config.ts`) the co-change twin warnings come first — when the PR edits a file whose historical co-change partner was not touched, each warning carries the shared-commit counts and the receipt commits that make it checkable:

```markdown
## dowsing — risk assessment

`origin/main...HEAD`: 21 files changed, 16 analysed across 4 packages

### 🔗 Files that usually change together with these — untouched in this PR

History, not judgement: each row is a falsifiable claim with the commits
that back it. If a pair is intentionally diverging, add it to
`diff.ignoreCoChangePairs` in `dowsing.config.ts` and it will never be
flagged again.

- This PR edits `admin-web/src/lib/server-api.ts` but not
  `customer-web/src/lib/server-api.ts` — in **41 of 45** recent meaningful
  changes to `admin-web/src/lib/server-api.ts`, both changed in the same
  commit (91%). The two packages have **no dependency edge** — nothing but
  history connects them.
  Last times: `3f21ab90` (2026-05-02), `b7c44e12` (2026-04-19),
  `91d0f3aa` (2026-03-30). It may not need changing — worth a look.

> **It touches 7 hotspots.** These change often and are complex — review them closely.

| file                             | hotspot | health | commits | lines |
| -------------------------------- | ------: | -----: | ------: | ----: |
| `packages/core/src/report.ts` 🔥 |    0.96 |   10.0 |       6 |    76 |

### 🔗 Packages that usually change alongside these, but were not touched

| changed         | not touched            | degree | co-changes |
| --------------- | ---------------------- | -----: | ---------: |
| @acme/admin-web | **@acme/customer-web** |    33% |         91 |
```

The twin warnings are advisory only: at most three per run, absent when nothing is missed, and they never affect the exit code — `diff` is a comment, `check` is the gate. They ship off by default because dowsing's own pre-registered study found warned pairs received a corrective partner edit only about 1.26× as often as matched controls, short of the frozen pass bar of 2× and ≥ 40% ([the numbers](/metrics/validation)) — opt in for the checkable history, not for missed-edit detection.

::: tip It does not judge whether the change is correct
dowsing is not a linter. It never says "this change is wrong". It surfaces what history knows about the ground you stepped on and asks you to confirm. Even when a usual co-change partner was left untouched, it adds "it may not need changing" — a co-change warning is a historical fact, not a detected mistake.
:::

## GitHub Code Scanning (SARIF)

```bash
dowsing check --sarif dowsing.sarif
```

```yaml
- uses: github/codeql-action/upload-sarif@v4
  with:
    sarif_file: dowsing.sarif
    category: dowsing
```

### It deliberately does not emit everything

SARIF output is limited to **findings — places where several indicators overlap — and threshold violations**.

Listing every smell as an alert produces thousands of entries — exactly the noise dowsing exists to avoid. It surfaces the few places where several indicators overlap, with the evidence attached, and leaves the rest silent. dowsing is not a replacement for a static-analysis linter.

The analysis conditions (time window, exclusion counts, whether the clone was shallow) are kept in `properties`, so you can always tell what the result was based on.

## Templates

Two are provided in [templates/github-actions/](https://github.com/yhay81/dowsing/tree/main/templates/github-actions).

| File                | Purpose                        |
| ------------------- | ------------------------------ |
| `dowsing-pr.yml`    | Comment risk assessment on PRs |
| `dowsing-check.yml` | Quality gate + Code Scanning   |

Copy them as-is. They also document how to choose thresholds.

## Runtime on a monorepo

For reference — 3,920 commits, 40 packages, 2,238 files:

| Command                  | Time  |
| ------------------------ | ----- |
| `analyze`                | ~7 s  |
| `analyze --verify-churn` | ~12 s |
| `diff`                   | ~8 s  |

Comfortably within what you can afford in CI.
