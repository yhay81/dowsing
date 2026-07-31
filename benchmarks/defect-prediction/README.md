# Does the hotspot ranking predict defects?

The numbers published at <https://dowsing.yhay81.com/metrics/validation> come from
this harness. It exists so the claim can be checked rather than believed —
including by us, whenever the formula changes.

```bash
pnpm run build                                   # the harness drives the built CLI
node benchmarks/defect-prediction/run.mjs        # every repository
node benchmarks/defect-prediction/run.mjs --repo vitejs/vite
node benchmarks/defect-prediction/run.mjs --json results.json
```

Clones are cached under `.cache/` (gitignored, several GB — full history is
required, and a shallow clone would silently produce meaningless numbers). Set
`DOWSING_BENCH_CACHE` to put them elsewhere. The first run takes a long time; the
rest reuse the clones.

## What it does

For each repository in [repos.json](./repos.json):

1. Check out the last commit before the split date into a detached worktree.
2. Run **`dowsing analyze --json`** there, over the 12 months before the split.
3. Read the next 12 months of history for `fix:` commits that also reference an
   issue, counting them per file.
4. Score every variant against those labels.

Step 2 is deliberate: the harness drives **the CLI, not the internals**. It goes
through the same interface a third party would, so what it validates is the
published behaviour rather than a private code path that could drift from it.

## Why the split

Training and scoring on the same period lets the fixes themselves inflate the
churn being scored — the metric ends up predicting its own input. The split makes
it a forecast: score the world as of one date, then check what actually broke.

## Population and labels

- **Population**: files present at the split **and** touched during the test
  window. Without the second condition the metric mostly rediscovers which files
  are alive, which is a different question with a much more flattering answer.
- **Positive**: at least one commit touching the file in the test window has a
  conventional-commit `fix` type and references an issue.

That label is a proxy. It misses defects fixed without the convention, and counts
fixes that were not defects. Repositories with fewer than 30 labelled files are
excluded from scoring rather than reported with a wide error bar.

## Metrics

- **AUC** over the whole ranking. Ties take their average rank, so a variant that
  collapses many files onto a single value is neither rewarded nor punished for
  the arbitrary order inside that block.
- **Lift at top 20** — how many times the base rate the top of the list achieved.
  This is closer to how the tool is used: nobody reads a whole-repository
  ranking, they read the top.
- Lift is also reported against stricter labels (fixed 3+ and 5+ times), because
  that is where the complexity term turns out to matter.

## Variants

| Variant               | Score                          | Question it answers                            |
| --------------------- | ------------------------------ | ---------------------------------------------- |
| `hotspot`             | whatever the CLI produced      | the shipped behaviour                          |
| `churn`               | commit count                   | is change frequency enough on its own?         |
| `LoC`                 | lines of code                  | is file size enough on its own?                |
| `cognitive`           | cognitive complexity           | is complexity enough on its own?               |
| `no-zero-cut`         | rank(churn) x rank(LoC)        | how much does the never-changed cut cost?      |
| `freq^0.5*size`       | change frequency de-emphasised | should size weigh more?                        |
| `freq*size^0.5`       | size de-emphasised             | should change frequency weigh more?            |
| `freq*cognitive`      | cognitive as the proxy         | `--complexity cognitive`, where size drops out |
| `freq*sqrt(cog*size)` | both, combined                 | does keeping size alongside help?              |

The last four exist because of a specific finding: plain lines of code beat the
shipped ranking on AUC. The obvious response is "then weight size differently",
and these make that testable instead of arguable.

## A warning about tuning

Picking the variant that scores best on these repositories and shipping it is
overfitting, and the sample is eight repositories of popular OSS libraries. A
weight change should be justified by a mechanism, checked here, and then
confirmed on a repository that was not used to choose it.
