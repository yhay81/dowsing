---
description: "The falsification record: a pre-registered harness, the verdict that went against our own formula, and what replaced it."
---

# Does it actually work?

"Fix hotspots first and you get the best return" was this project's founding
hypothesis. We built a pre-registered falsification harness to test it — and
**the verdict went against our own formula**. This page reports that result
first, because a tool that only publishes the runs it won is advertising,
not measurement.

```bash
pnpm run build
node benchmarks/decision-value/fixture.mjs   # the executable spec (85 hand-derived checks)
node benchmarks/decision-value/run.mjs       # the full evaluation
```

## The claim that was tested

Not "do hotspot files get fixed later" — the earlier study below asked that,
and we came to distrust it — but the claim the tool actually makes to its
user: **choosing 2–3 files from the top of the list spends a limited
refactoring budget better than the alternatives a sceptical engineer already
has** (`wc -l`, `git log | sort | uniq -c`, "what hurt last year").

The harness scores each top-20 menu against the following year's **rework
mass** — lines that die within 30 days of being written, computed from
per-line ages with no reliance on commit-message conventions — plus fix
follow-ups and reverts as a cross-checking panel. Two numbers per menu:
**capture** (the share of achievable rework it points at) and **density**
(rework captured per 1,000 lines recommended — the cost side of the budget).
The falsification conditions were written down before the run:
[docs/11-validation-methodology.md](https://github.com/yhay81/dowsing/blob/main/docs/11-validation-methodology.md).

## The verdict (8 repositories × 4 quarterly splits, 2026-08)

**F1 fired.** Against ranking by churn alone, the shipped
`rank(churn) × rank(size)` product added no capture (ahead in 3 of 8
repositories) and **lost on density in 8 of 8** — multiplying by size drags
large files into the menu without catching more rework. Against "what hurt
last year" (persistence) it also failed the pre-registered win rule.

| vs baseline        | capture wins | density wins |
| ------------------ | -----------: | -----------: |
| churn alone        |          3/8 |      **0/8** |
| file size (LoC)    |          5/8 |          6/8 |
| last year's rework |          4/8 |          1/8 |

Two findings survived. At **top-10 the product beats file size in every
robustness cell** — the top of the list is real, and size alone is not a
substitute there. And menus are **stable across quarters** (median Jaccard
0.38–0.90), so the workflow of maintaining a standing shortlist holds. The
sub-claim that complexity predicts whether one fix will be enough was **not
supported** and has been withdrawn from this site.

## What changed because of this

- **No more composite headline.** dowsing now emits decomposed
  [change-pattern metrics](/reference/schema#changecontext) — chronicity as
  slice occupancy of the commit sequence, recency in change units, co-change
  amplification, package-boundary crossing — each a plain number judged
  against the repository's own baseline, by you or by your agent. No
  weights, and no calendar units anywhere in a metric definition.
- **Contaminants the harness surfaced were fixed in the tool**: value-only
  version bumps no longer count as effective churn, and bracket-less machine
  accounts (release bots without `[bot]` in the name) are excluded.
- The hotspot view remains available — with this page as its caveat.

## The earlier defect-prediction study (superseded)

Earlier versions of this page reported AUC and lift against "files touched
by `fix:` commits". Those numbers were reproducible, but the design answered
the wrong question in three ways: the label measured commit-message culture
rather than code (nest had 406 fix-typed commits and 5 with issue
references, so it was dropped for "insufficient labels"); the population was
conditioned on files touched in the future, which no deployed user can know;
and AUC scores the entire ranking, including the 95% nobody reads. The full
post-mortem is
[docs/11 §0](https://github.com/yhay81/dowsing/blob/main/docs/11-validation-methodology.md);
the study survives as a continuity appendix in
[`benchmarks/defect-prediction`](https://github.com/yhay81/dowsing/tree/main/benchmarks/defect-prediction).

## What remains unproven

- The co-change twin warnings in [`dowsing diff`](/guide/closing-the-loop)
  are presented as **historical facts with receipt commits, not as caught
  mistakes**. Whether a warning corresponds to a real missed edit has not
  been measured. A pre-registered study design is frozen in
  [docs/12](https://github.com/yhay81/dowsing/blob/main/docs/12-rethink.md);
  until it passes, this site makes no "prevents missed edits" claim — and
  the result will be published here, pass or fail.
- The decomposed metrics are **observations and exposure measures, not
  forecasts — and this has now been measured, not just claimed**: used alone
  as predictive rankings they beat neither churn nor persistence on future
  rework or future shotgun-edit mass (every sign test failed, 2026-08 v2
  run). Chronicity came closest; transitive blast radius predicts almost
  nothing — deep type contracts are the _stable_ part of a codebase, so read
  it as "exposure if changed", never as likelihood. Numbers in
  [docs/04 §B-2](https://github.com/yhay81/dowsing/blob/main/docs/04-metrics.md).
- Repository expansion to 16 with a sealed holdout has not happened; today's
  subjects are 8 popular OSS TypeScript projects, which is a monoculture.
- Nothing here measures whether _acting_ on any recommendation pays off.
  That is a causal question repository history cannot answer; it needs
  [`dowsing diff`](/guide/closing-the-loop) in your own loop.

Every threshold and weight in dowsing is a hypothesis, labelled as one. If
you run the harness and get a different answer, that is a useful result —
[open an issue](https://github.com/yhay81/dowsing/issues).
