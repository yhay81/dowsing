---
description: "Measuring whether a refactor actually helped"
---

# Measuring the effect

Advice about where to look is cheap. What a change actually did — and what it left untouched — can be measured. `dowsing diff` does both, after any change, by anyone.

```bash
dowsing diff origin/main --co-change
```

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30

📉 Measured complexity (base → head):
  cognitive -41 / cyclomatic -22 / LoC -111
```

Two answers in one run:

- **Did the change leave a co-change twin untouched?** Opt-in, with `--co-change` or a `diff.coChange` block in the config. When a changed file has a historical partner that was not edited, dowsing states the history — shared-commit counts and receipt commits included — and stops there. The partner may not need changing; the warning is a question for the author, silent when nothing is missed, capped at three, and never a build failure.
- **What did the change do to complexity?** Negative numbers are improvements. When nothing improved, that is reported as it is.

## How it works

The twin warnings come from the same analysis as [hidden coupling](./reading-results#co-change-twin-warnings-are-questions-not-instructions): pairs that repeatedly changed in the same commit, filtered to high confidence (≥ 0.75 by default, ≥ 8 shared commits — the thresholds that passed the usefulness study's noise budget, both configurable under `diff.coChange`), with pairs listed in `diff.ignoreCoChangePairs` and files deleted at head never suggested.

For the complexity delta, dowsing reads every changed file **at both revisions** — straight from git, not from your working tree — parses each one, and subtracts.

That has a useful consequence: it does not care who made the change. A hand-written commit, an agent's refactor, an automated codemod, or a PR in CI all measure the same way. The delta needs nothing opted into and no model to call.

## dowsing does not do the fixing

Earlier versions had a `dowsing fix` that delegated the edit to Claude Code, verified it, and measured the delta. It worked — but the usual call path is _agent → dowsing_, and having dowsing launch another agent inside that call inverts the relationship. The outer agent has the conversation, the review loop, and the user; it is in a far better position to make the change.

So the fixing was removed and the measuring was kept. In exchange, measuring got cheaper and more frequent: it now runs on every PR instead of only on changes dowsing itself caused.

## In a pull request

```bash
dowsing diff origin/main --co-change --markdown
```

The Markdown output carries the twin warnings (when opted in), the risk of what the PR touched, **and** the complexity delta, ready to post as a comment — see [CI integration](./ci) for the full shape.

| metric     | base | head | delta |
| ---------- | ---: | ---: | ----: |
| cognitive  |  180 |  139 |   -41 |
| cyclomatic |   96 |   74 |   -22 |
| LoC        |  620 |  509 |  -111 |

A ready-made workflow lives in [templates/github-actions/](https://github.com/yhay81/dowsing/tree/main/templates/github-actions). Remember `fetch-depth: 0` — with a shallow clone there is no history to measure against.

## What it does not tell you

- **It does not judge the change.** Complexity going up is not automatically bad: a genuine new feature adds branches. The number is context for a reviewer, not a gate.
- **It does not claim a warning is a missed edit.** A co-change twin warning is a historical fact with receipts, nothing more — the pre-registered usefulness study found warned pairs received a corrective partner edit only about 1.26× as often as matched controls, short of the frozen pass bar of 2× and ≥ 40% ([the numbers](/metrics/validation)), which is why the warnings are opt-in. Treat one as a question, not a defect report.
- **It only sees analysable files for the complexity delta.** `.ts` / `.tsx` sources that are not generated or vendored. (Twin warnings can involve any tracked file — `README.md` and its translation, say.)
- **It is not a quality score.** For a threshold you can fail a build on, use [`dowsing check`](./ci).
