---
description: "Does hotspot ranking actually predict defects? Six repositories scored, reproducible from a committed harness — including the variants that did not help."
---

# Does it actually work?

"Fix hotspots first and you get the best return" is a hypothesis. This page is the
attempt to falsify it, run on public repositories, from a harness you can run yourself.

::: warning An earlier version of this page published different numbers
Those came from an ad-hoc run that left nothing behind, and they do not reproduce.
Most importantly, it claimed that plain lines of code beat the hotspot ranking in
seven of eight repositories — under the harness below, that happens in two of six.
Everything here now comes from
[`benchmarks/defect-prediction`](https://github.com/yhay81/dowsing/tree/main/benchmarks/defect-prediction),
which is committed, and which drives `dowsing analyze --json` rather than any
private code path.
:::

```bash
pnpm run build
node benchmarks/defect-prediction/run.mjs
```

## The setup

Eight mature TypeScript repositories. Split date 2025-08-01: train on the 12 months
before it, score against the 12 months after.

The split matters. Measure both on the same period and the fixes themselves inflate
the churn you are scoring with, so the metric predicts its own input.

A file counts as defective when a commit touching it in the test window has a
conventional-commit `fix` type **and** references an issue.

| Repository            | Analysable files at split | Population | Base rate |
| --------------------- | ------------------------: | ---------: | --------: |
| vuejs/core            |                       476 |        219 |     83.6% |
| jestjs/jest           |                       837 |        234 |     36.3% |
| vitejs/vite           |                       475 |        239 |     65.7% |
| microsoft/playwright  |                      1090 |        807 |     47.1% |
| nrwl/nx               |                      3977 |       2552 |     56.2% |
| angular/angular       |                      5020 |       2375 |     10.2% |
| nestjs/nest           |                         — |          — |  excluded |
| storybookjs/storybook |                         — |          — |  excluded |

nest and storybook are excluded from scoring: both squash-merge without enforcing the
convention, leaving 12 and 6 labelled files. That is a limitation of the label, not a
result about those projects.

**Population** is files present at the split _and_ touched during the test window.
Without the second condition the metric mostly rediscovers which files are alive.

## Overall ranking (AUC)

| Repository           | hotspot | churn |   LoC | cognitive |
| -------------------- | ------: | ----: | ----: | --------: |
| vuejs/core           |   0.624 | 0.577 | 0.684 |     0.562 |
| jestjs/jest          |   0.623 | 0.606 | 0.610 |     0.547 |
| vitejs/vite          |   0.726 | 0.694 | 0.734 |     0.703 |
| microsoft/playwright |   0.694 | 0.692 | 0.659 |     0.647 |
| nrwl/nx              |   0.679 | 0.667 | 0.651 |     0.667 |
| angular/angular      |   0.769 | 0.715 | 0.750 |     0.670 |
| **average**          |   0.686 | 0.659 | 0.681 |     0.633 |

Lines of code is a strong baseline — defect-prediction research reports file size as
hard to beat, and it lands within 0.005 of the shipped ranking on average here. It wins
outright on vue and vite. But it does not dominate: hotspot is ahead in four of six and
on the average.

Note also that hotspot's complexity proxy **is** lines of code by default. The columns
differ by whether change frequency is multiplied in, not by whether size is considered.

## The top of the list

AUC scores the entire ordering, and nobody uses the tool that way. The actual use is
"show me the top 10 or 20". Base rates vary between repositories, so the comparison is
by lift — how many times the base rate the top 20 achieved.

| Positive case                | hotspot | churn |  LoC | cognitive |
| ---------------------------- | ------: | ----: | ---: | --------: |
| Fixed at least once          |    2.39 |  2.25 | 1.76 |      2.10 |
| **Fixed 3+ times** (chronic) |    6.63 |  6.43 | 4.48 |      6.14 |
| **Fixed 5+ times**           |   14.43 | 14.11 | 6.05 |     12.52 |

This is where the gap opens. At the top of the list, hotspot is worth roughly 1.4x what
size alone is for finding files that break once, and **2.4x** for finding the files that
break repeatedly.

Size does badly here for a specific reason: it pushes large-but-stable files to the top.
Multiplying by change frequency drops them.

**The correlation is global; the value is local.** The right measure for this tool is
precision@K, not AUC.

## What the complexity term contributes

Change frequency alone is close behind hotspot everywhere (14.11 vs 14.43 for chronic
files), so it is fair to ask what multiplying by complexity buys. The answer is
consistent but small on this data, and it grows as the label gets stricter — 6% at "at
least once", 3% at 3+, 2% at 5+.

The reading it supports: **complexity does not predict whether a file will break so much
as whether one fix will be enough.** A simple file gets fixed once and stays fixed.

## Variants that did not work

The obvious response to "size is a strong baseline" is to weight it differently. The
harness scores those variants so the question is testable rather than arguable.

| Variant                                     |   AUC | lift 3+ | Verdict                           |
| ------------------------------------------- | ----: | ------: | --------------------------------- |
| `hotspot` (shipped)                         | 0.686 |    6.63 | —                                 |
| `freq^0.5 * size` (size weighted up)        | 0.686 |    6.57 | no better                         |
| `freq * size^0.5` (frequency weighted up)   | 0.680 |    6.53 | better at "fixed once" only       |
| `rank(churn) * rank(size)` without zero cut | 0.684 |    6.63 | no measurable cost                |
| `freq * cognitive`                          | 0.656 |    6.49 | the `--complexity cognitive` path |
| `freq * sqrt(cognitive * size)`             | 0.663 |    6.65 | slightly better than above        |

Three things fell out of this:

- **Re-weighting size does not help.** Both directions land within noise of the shipped
  formula on six repositories.
- **The hard zero for never-changed files costs nothing.** dowsing scores a file that
  has never been touched as 0 regardless of how complex it is. That was expected to hurt
  AUC by collapsing many files onto one value; it does not, measurably.
- **When you pass `--complexity cognitive`, size drops out of the score entirely, and
  putting it back helps.** `freq * sqrt(cognitive * size)` beats `freq * cognitive` on
  AUC and on both chronic labels. Small, but consistent — and it is the one place where
  the "use the thing that works" argument actually applies.

## What this means when you use it

- **Read the top of the list, not the ranking.** The evidence supports "the top 10–20
  are worth your attention", not "file #400 is safer than file #380".
- **The target is chronic files.** The advantage over both size and raw change frequency
  is largest for files that get fixed again and again.
- **`--complexity loc` (the default) is the validated path.** The cognitive and
  cyclomatic proxies score lower here.

## Limits of this validation

- Six repositories scored, all popular OSS libraries and frameworks. Application
  codebases and private monorepos may behave differently.
- **Base rates are high** — 83.6% on vue means lift is capped near 1.2 there, so the
  lift numbers compress badly on repositories where nearly every touched file gets a fix.
- `fix:` plus an issue reference is a proxy for "a defect existed here". It misses
  defects fixed without the convention and counts fixes that were not defects.
- One split date per repository. No cross-validation across windows.
- Nothing here measures whether _acting_ on the ranking improved anything. That needs a
  before-and-after measurement, which is what [`dowsing diff`](/guide/closing-the-loop) is for.

Every threshold and weight in dowsing is a hypothesis, labelled as one. If you run the
harness and get a different answer, that is a useful result —
[open an issue](https://github.com/yhay81/dowsing/issues).
