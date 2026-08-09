# Does the menu spend a refactoring budget well?

Tier 1 of [docs/11-validation-methodology.md](../../docs/11-validation-methodology.md):
does dowsing's top-20 concentrate the **next year's avoidable cost** — measured
as convention-free rework mass, not defect labels — better than the
alternatives a sceptical engineer already has (`wc -l`, `git log | sort |
uniq -c`, "what hurt last year")? This replaces the defect-prediction framing
of [`benchmarks/defect-prediction`](../defect-prediction), which survives as an
appendix continuity metric (docs/11 §0, §5.4).

```bash
pnpm run build                                    # the harness drives the built CLI
node benchmarks/decision-value/fixture.mjs        # golden fixture — run this first
node benchmarks/decision-value/run.mjs            # every repository
node benchmarks/decision-value/run.mjs --repo vitejs/vite
node benchmarks/decision-value/run.mjs --json results.json
```

Clones are shared with `benchmarks/defect-prediction/.cache` (set
`DOWSING_BENCH_CACHE` to relocate). Stage 1 timelines and per-split
`dowsing analyze` reports are cached under `cache/`; a formula change re-runs
Stage 2 only (docs/11 §12.3).

## Structure

- [`fixture.mjs`](./fixture.mjs) — **the executable spec** (docs/11 §12.1): a
  synthetic repository with planted renames, bots (bracketed and bracket-less),
  value-only version bumps (bot-run and human-run), sweeps, format-only
  commits, bystander fixes, age-bucketed rework and a revert; every expected
  number is hand-derived. No result is trustworthy while this is red.
- [`lib/timeline.mjs`](./lib/timeline.mjs) — Stage 1: one first-parent pass
  with `-M50% -w --unified=0`, per-file line-age maps, rename chains,
  bot/sweep/value-bump exclusions, split snapshots.
- [`lib/evaluate.mjs`](./lib/evaluate.mjs) — Stage 2: proxy masses (P1
  attention, P2 fix-label with bystander weighting, P3a episodes, P3b
  short-lived lines, P4 reverts), menus, OCap/Dens/Best3, seeded null band,
  sub-claim contrasts.
- [`run.mjs`](./run.mjs) — orchestration, per-repo diagnostics, aggregation
  (repo-level medians + sign tests), and the falsifier verdicts F1–F4 printed
  verbatim (docs/11 §8).

## Co-change precision study (docs/12 pre-registration)

Measures the shipped `dowsing diff` missed-co-change warning against the
frozen registration in [docs/12-rethink.md](../../docs/12-rethink.md): replay
each repository's change units, fire the shipped selection (coupling defaults

- `selectMissedFileCoChanges` defaults) against a pair set frozen every 25 CUs
  over the shipped 1000-CU window, and score whether the same author edits the
  untouched partner within K = 20 change units. Controls are the nearest
  commits that changed the same file while the pair was cold.

```bash
node benchmarks/decision-value/cochange-fixture.mjs     # golden fixture first
node benchmarks/decision-value/cochange-precision.mjs   # writes cochange-precision-results.json
node benchmarks/decision-value/cochange-precision.mjs --repo vitejs/vite
# the one pre-registered noise adjustment (marks the output as adjusted):
node benchmarks/decision-value/cochange-precision.mjs --min-confidence 0.8 --min-shared 8
```

- [`cochange-fixture.mjs`](./cochange-fixture.mjs) — executable spec: planted
  hot pair, reverse-direction firing, deleted partner, bot/format-only
  exclusion, >50-file changesets, rename identity, control matching; every
  expected number hand-derived.
- [`lib/cochange.mjs`](./lib/cochange.mjs) — mirrors of the shipped
  `computeFileCoupling` and `selectMissedFileCoChanges`, plus the replay.
- [`lib/cochange-stream.mjs`](./lib/cochange-stream.mjs) — the CLI's
  `collectGitHistory` stream (calendar mode) with presence tracking.

Streams are cached under `cache/*.cochange.json`; clones are shared with the
main harness via `DOWSING_BENCH_CACHE`.

## Reading the output

The diagnostics table comes first by design (docs/11 §12.4): label coverage
with degeneracy flags, dormant-mass share (the test of "code nobody touches
does not hurt you"), born-mass share (future cost unreachable by _any_
ranking of today's files), and the CLI-vs-recomputed menu agreement.

`OCap` is capture of the oracle-achievable rework at k; `Dens` is rework
captured per recommended KLoC (the cost side of the budget). A verdict of
`F1 FIRED` means the shipped ranking did not consistently beat size, churn
and persistence — in that case the honest recommendation is the winning
baseline, and the published claims must say so.
