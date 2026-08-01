# 11. Validation methodology — measuring the decision, not the defect

Status: **design, not yet implemented**. This document specifies the evaluation
that should replace the methodology of [`benchmarks/defect-prediction`](../benchmarks/defect-prediction)
(the code survives; its role changes — see §0 and §5.4). It is written to be
implementable without follow-up questions: every definition carries its
parameters, and every parameter is in the registry in Appendix A.

The claim under test, stated once and referred to throughout:

> **An engineer with a limited refactoring budget — a day to a sprint — who picks
> 2–3 files from dowsing's top 10–20 spends that budget better than they would
> using the alternatives actually available to them** (gut feeling, the most
> recently painful file, a linter's warning list, file size, raw churn).

Everything below must trace to that sentence. It is a claim about the value of a
**decision**, which has a benefit side (what improves if you act) and a cost side
(what acting costs). Both are in scope. So is the honest possibility that parts
of the claim cannot be measured from repository history at all — §10 says which
parts, plainly.

---

## 0. Verdict on the current evaluation

The current harness ([`benchmarks/defect-prediction/run.mjs`](../benchmarks/defect-prediction/run.mjs),
published at [`site/metrics/validation.md`](../../site/metrics/validation.md))
borrows the defect-prediction framing: score files at a split date, then check
which files were touched by convention-conforming fix commits in the following
12 months. It is aimed at the wrong construct, in three separable ways:

1. **Wrong outcome.** "Touched by a `fix:` commit with an issue reference" is a
   binary label of fault-attribution-by-convention. The decision does not care
   whether a file was ever _at fault_; it cares where future **cost**
   concentrates and whether spending refactoring effort there pays. The label
   also measures each project's commit-message culture more than its code: nest
   had 406 `fix`-typed commits and 5 with issue references, so it was dropped
   for "insufficient labels" — a fact about nest's changelog tooling, not about
   nest's code.

2. **Wrong population.** Restricting the population to files _touched during the
   test window_ conditions on the future. It bakes the easiest and most valuable
   part of the forecast — _which files will receive attention at all_ — into the
   population instead of testing it. Two consequences follow directly. First,
   the wild base rates (83.6% on vue, capping lift at ~1.2 arithmetically).
   Second, and worse: within already-touched files the churn factor has much
   less work to do, so the finding "LoC nearly ties hotspot on AUC" is partly an
   artifact of the restriction. The tool's central mechanism — _don't touch
   dormant code however ugly it is_ — is assumed by the population filter rather
   than tested by it. A deployed user cannot apply this filter; it uses
   information from the future.

3. **Wrong unit and metric.** AUC's unit is the file pair, integrated over the
   entire ranking — including the bottom 95% no engineer will ever read. The
   product's unit is the _menu_: one ranked list per repository per decision,
   of which the top 10–20 is read and 2–3 entries are acted on. Lift at 20 was
   a step in the right direction but inherits the binary label and the
   incomparable base rates, and averaging lifts across repositories with base
   rates from 10% to 84% produces a number with no interpretation.

A fourth, structural problem: two implementations of this same design produced
numbers differing by ~2× and opposite conclusions about whether size beats the
ranking (see the warning box on the published page). When a design is that
sensitive to unstated definitional choices, the definitions are part of the
methodology. §12 makes them executable.

**What survives.** The split protocol (score with pre-split data only) is
correct and kept. The drive-the-CLI-not-the-internals rule is correct and kept.
The variant-comparison habit and the repository cache are kept. The AUC/lift
tables survive only as an appendix continuity metric (§5.4) so old and new
numbers can be compared side by side once.

---

## 1. The claim, decomposed into constructs

For the claim to hold, five things must be true. They are distinct constructs
with different measurability, and conflating them is how the current evaluation
went wrong.

| #   | Construct            | Statement                                                                                                                                                            | Measurable from git?                                                                                                                                                                                    |
| --- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | **Future attention** | Files at the top of the menu will continue to be worked in during the payback horizon. A refactor of a file nobody touches again returns ~0.                         | **Yes** — future change units touching the file.                                                                                                                                                        |
| C2  | **Friction**         | Work in those files costs more than work elsewhere — per work episode, not just in aggregate — and specifically includes the "one attempt was not enough" component. | **Partly** — via proxies: follow-up fixes, reverts, short-interval rework (§3). Reading cost and fear leave no commits.                                                                                 |
| C3  | **Tractability**     | The recommended files can be meaningfully improved within the stated budget. A 15,000-line god-file may rank #1 and be untouchable in a day.                         | **Weakly** — size as a cost proxy; the density metric (§5) penalises menus that hide cost.                                                                                                              |
| C4  | **Effectiveness**    | Acting (refactoring) actually reduces the future friction.                                                                                                           | **No** — this is a causal counterfactual; history contains no randomised interventions on our recommendations. §9 gives a descriptive observational design; §10 gives the designs that would answer it. |
| C5  | **Superiority**      | The alternatives the engineer actually has select worse files.                                                                                                       | **Partly** — mechanical alternatives (size, churn, recency, persistence) are reconstructable; _gut feeling is not in git_ and is only reachable via Tier 3.                                             |

The evaluation is therefore **tiered**:

- **Tier 1 (automated, cheap, re-run on every formula change)** tests
  C1 + C2 jointly — "the menu concentrates future avoidable cost" — against the
  mechanical half of C5, with C3 enforced by the metric's cost denominator.
  Tier 1 is a **necessary-condition test**: if it fails, the claim is dead and
  no further tiers are worth running. Passing it does **not** establish the
  claim; it establishes that the menu points at the right part of the codebase.
- **Tier 2 (automated, descriptive)** checks whether historical refactorings
  of hotspot-like files were followed by reduced friction. Observational,
  confounded, explicitly non-confirmatory (§9).
- **Tier 3 (needs humans or the future)** is where C4 and the gut-feeling half
  of C5 actually live (§10).

Public claims must be phrased at the tier that supports them. Templates in §8.4.

---

## 2. Shared operational definitions

These definitions are shared by every proxy, metric, and baseline. Each carries
a **[convention]** flag when it encodes a project's habits rather than a
property of the code — per the principle in
[09-pitfalls.md](./09-pitfalls.md) that history data is polluted and the
pollution must be named.

### 2.1 Change unit (CU)

A **change unit** is a commit on the **first-parent line of the default
branch**. Its diff is taken against its first parent; its message is the commit
message.

Rationale: "commit" granularity is a convention (nest's 406 fix commits vs
vue's 183 partly reflect commit-batching habits). First-parent walking makes a
squash-merged or merge-committed PR one unit, which is the closest available
approximation of "one intentional change" and improves cross-repository
comparability. **[convention]** — on rebase-merge repositories a PR remains
several CUs; the merge-style diagnostic (§6.3) reports the share of merge
commits per repository so readers can see which regime each repo is in. This is
a residual convention dependence we accept and disclose, not one we can remove.

### 2.2 Exclusions

Applied identically to the scoring window and the outcome window (asymmetric
filtering would let excluded work count as outcome but not as input, or vice
versa):

- **Bot CUs**: author matches the same bot detection the tool itself uses
  (`isBot` in `packages/cli/src/core/git/types.ts`). The evaluation must call
  the tool's implementation or vendor its exact list; the spec publishes it.
- **Format-only CUs**: on the scoring side, whatever `dowsing analyze` already
  excludes (its AST-verified churn). On the outcome side, running AST
  verification for every CU is too expensive; instead outcome diffs are
  computed with `-w --ignore-blank-lines` (whitespace changes vanish) plus the
  **sweep guard**: any CU touching more than 30% of the population files in one
  unit is excluded entirely. The sweep guard catches formatter migrations,
  license-header passes, and version bumps. Failure mode: it also excludes
  genuine repo-wide refactors — rare, and arguably right to exclude from a
  _cost_ measure; the count of sweep-excluded CUs is a published diagnostic.
- **Value-only bump CUs** (amended 2026-08-01, addendum item 9): a CU whose
  every hunk pairs its deletions and additions such that the lines are
  identical after string literals and standalone numbers are replaced with
  placeholders — release automation rewriting version strings without
  touching structure. Excluded like bots and sweeps, mirroring the tool's AST
  `value-only` verdict (docs/04 §C-2); the count is a published diagnostic.
  Motivated by the storybook contaminant (addendum): its bump CUs touch far
  below the sweep threshold, so the sweep guard never caught them.
- **Reverted pairs are NOT excluded**: a revert and its target are both real
  work and count toward cost (P4 counts them specifically).

### 2.3 File identity

File identity follows **rename chains built from per-CU rename detection**
(`--find-renames=50%` on first-parent diffs), maintained forward in one pass.
`--follow` is per-file and unreliable; a single forward identity map is
deterministic and cheap.

- A renamed file keeps its identity (and its history).
- A **split** file: the half that git reports as the rename continues the
  identity; the extracted half is a **new file**. Failure mode, named: after a
  team splits a god-file — exactly the intervention the tool recommends — the
  extracted halves start with zero history and score ~0. This is a property of
  the tool as much as of the evaluation; the evaluation must not silently
  reward or punish it, so file **birth dates** are tracked and §4.3 defines how
  newborn files enter the accounting.

### 2.4 Population

The population of a cell (§4) is **exactly the file set that
`dowsing analyze --json` reports at the split revision**, minus `.d.ts` (as the
current harness already does). No other filtering, and in particular **no
conditioning on anything that happens after the split**. The tool's own
include/exclude defaults are part of the product under test: if the menu fills
with test files or generated code, that is a product finding to surface, not to
filter away. Diagnostic: share of files matching test globs
(`**/*.{test,spec}.*`, `**/__tests__/**`) in each menu.

### 2.5 File classes at the split

- **hot / warm**: ≥1 CU touching the file in the input window.
- **dormant**: existed at split, 0 CUs in the input window. (The tool scores
  these 0 by design.)
- **born**: created after the split (identity-chained, so a rename is _not_ a
  birth).

These classes partition future cost mass in §4.3.

---

## 3. Outcome proxies

The construct to be proxied: **avoidable future cost incurred in a file**. No
single proxy is credible; the design uses a **panel** and requires directional
agreement (§8). Each proxy is a per-file **non-negative mass** over an outcome
window, not a binary label — this single change removes the base-rate
degeneracy that crippled the current design (there is no base rate to cap
lift; a file simply accumulates mass or does not).

### 3.1 P1 — attention mass

**Definition**: number of non-excluded CUs in the outcome window whose diff
touches the file.

**What it measures**: C1 only. It is the multiplier on any friction reduction,
not evidence of friction itself.
**Failure modes**: healthy feature work counts identically to painful work; a
file under active planned development looks "costly". That is why P1 is never
used alone — it anchors the panel's attention axis.
**Convention dependence**: low (CU definition only).

### 3.2 P2 — fix mass **[convention]**

**Definition**: over CUs in the outcome window whose subject matches the
**strict** label `^(fix|hotfix)(\([^)]*\))?!?:` (case-insensitive), each CU
distributes a total credit of 1 across the files it touches, proportional to
`changed_lines(file) / changed_lines(CU)` (added+deleted, after `-w`). A file's
P2 mass is the sum of its credits. A **loose** variant uses
`\bfix(es|ed|ing)?\b|\bbug\b` anywhere in the subject.

The **issue-reference requirement is dropped**. It measured changelog tooling
(nest: 406 → 5) and its removal is the single largest label repair available.

**Line-share weighting** is the bystander mitigation: a fix that changes 40
lines in the culprit and 1 line in a call site credits the culprit 40× more.
Failure mode: tangled CUs (fix + feature in one unit,
[09-pitfalls.md §1](./09-pitfalls.md)) still smear credit; large mechanical
edits inside a fix CU still attract credit.

**Coverage guard (per repository, per label variant)**: the label is usable in
a repository only if between 2% and 50% of non-excluded CUs in the window match
it. Outside that band the label is **flagged degenerate and not scored for that
repository** — the repository itself is _not_ dropped (it still has P1/P3/P4).
This replaces the current design's silent repository exclusion.

**Convention dependence**: high, and irreducible. P2 exists as the bridge to
the defect-prediction literature and the old numbers, not as the primary.

### 3.3 P3 — rework mass (primary)

The direct operationalisation of "one attempt was not enough", and deliberately
convention-free. Two variants; **P3b is primary**, P3a is the cheap
cross-check.

**P3b — short-lived lines.** Maintain, per file, a forward **line-age map**:
process non-excluded CUs chronologically; for each file diff (computed
`--unified=0 -w`, rename-aware), lines added are stamped with their birth CU
and timestamp; lines deleted are looked up. A deleted line whose age is
**≤ W = 30 days** is a **rework event** attributed to the file (and to the
birth CU, for §7). Blank lines are tracked positionally but flagged, and never
count as births or deaths (the spec originally said `--ignore-blank-lines`;
that flag hides count-_changing_ edits and would desynchronise every later
hunk position — see the addendum).

> `y_P3b(file, window)` = number of rework events whose _death_ falls in the
> window. Births may precede the window.

Mechanics that make this implementable and deterministic:

- Excluded CUs (bots, sweeps): their diffs **are applied** to the line-age map
  (otherwise subsequent diffs misalign) but lines they add carry an `excluded`
  birth mark (their later death is not a rework event) and deletions they make
  are not rework events.
- A file deletion kills all its lines; only the young ones (≤ W) count — a
  file added and thrown away within a month is rework, an old file being
  removed is not. No special case needed; the age rule handles it.
- Whole-line moves inside a file count as delete+add. Failure mode, named:
  code _motion_ inflates rework. `-w` removes re-indentation, which is the
  bulk of it; the residue is accepted and disclosed.
- Truncation at the window edge: lines born in the last W days of the window
  have not had their full chance to die. This truncation is identical for
  every ranking being compared, so comparisons are unaffected; absolute masses
  are slightly understated. Disclosed, not corrected.

**Failure modes of P3b as a construct**: fast-evolving areas rework lines for
_feature_ reasons (requirements changed, not "the fix failed") — overcounts;
workarounds that add code elsewhere instead of editing the bad code —
undercounts, and undercounts precisely the files people are afraid to touch
(see §11). Newborn-file initial churn: normal development rewrites its own
fresh lines; mitigated by excluding rework events in a file's first 14 days of
existence.

**P3a — episode length.** Partition a file's non-excluded CUs into **episodes**:
a new episode starts when the gap since the file's previous CU exceeds
**g = 14 days**. `y_P3a(file, window)` = Σ over episodes starting in the window
of (CUs in episode − 1), i.e. "returns to the file within an ongoing piece of
work". Convention dependence: low. Failure mode: planned incremental delivery
(a 5-PR feature) counts 4 — P3a cannot tell iteration from rework, which is
why it is the cross-check, not the primary.

**Compute note**: both variants come from one chronological pass over
first-parent diffs per repository. The pass is O(total diff lines), run once,
and cached as a **timeline** (§12.3); windows are slices of it. This is what
makes the whole design cheap to re-run.

### 3.4 P4 — revert mass

**Definition**: CUs matching `^Revert\b` in subject or `This reverts commit
<sha>` in body. Credit goes to the files of the **reverted** CU (resolve the
SHA; if unresolvable, fall back to the revert CU's own files), line-share
weighted. Sparse, high precision, low recall. **[convention]** — git's default
revert message; repos that reword lose recall.

### 3.5 P5 — PR friction (optional tier, off by default)

Where subjects carry `(#123)` squash suffixes, map CUs to PRs and fetch review
metadata (review rounds, time from open to merge) for the union of menu ∪
oracle files only (≤ ~60 files/cell keeps API usage within rate limits).
Measures review-culture as much as code friction; unevenly populated;
**never part of the primary decision rule**. Implement last, if at all.

### 3.6 Summary table

| Proxy                 | Construct facet      | Convention | Cost          | Role              |
| --------------------- | -------------------- | ---------- | ------------- | ----------------- |
| P1 attention          | C1                   | low        | trivial       | panel anchor      |
| P2 fix (strict/loose) | C2 via culture       | **high**   | trivial       | literature bridge |
| P3b short-lived lines | C2 "not done in one" | **low**    | one diff pass | **primary**       |
| P3a episode length    | C2                   | low        | trivial       | cross-check       |
| P4 reverts            | C2 (failed work)     | medium     | trivial       | precision anchor  |
| P5 PR friction        | C2 (review)          | medium     | API-bound     | optional          |

A result that appears under only one proxy is attributed to that proxy's
failure mode, not to the tool.

---

## 4. Population and unit of analysis

### 4.1 The cell

The **unit of analysis is the decision instance**: one (repository ×
split-date) **cell**. Within a cell, every ranking under comparison produces a
menu from identical inputs, and every menu is scored against identical realised
masses. Files are never pooled across repositories — a pooled regression over
files would let nx's 2,552 files outvote vue's 476 and would import every
between-repo confound (Simpson's paradox is the default in pooled repo data,
not the exception).

### 4.2 Split dates

**Rolling origins**: split dates every quarter, as many as the repository's
history supports with a full 12-month input window before and 12-month outcome
window after; minimum 4, target 8 (two years of quarterly decisions).
Consequence to disclose: adjacent cells share most of their windows, so
within-repository cells are heavily correlated — which is why inference happens
at the repository level (§5.3) and cells are never treated as independent.

What this buys: the current design's single split date cannot distinguish "the
formula works" from "the formula worked once". Rolling origins measure
**stability** (§5.5) and pave over split-date luck.

### 4.3 Where future mass may come from

Realised mass in the outcome window lands in three classes (§2.5):

- mass in **split-existing files** (hot, warm, or dormant at split) — the
  **reachable denominator**: every ranking under comparison could in principle
  have pointed at these files.
- mass in **born files** — unreachable by _any_ split-time ranking. Excluded
  from capture denominators, reported as the **unreachable share** so readers
  see how much of the future no ranking of today's files could address.
  (Renames are chained, so a renamed file is reachable, not born.)
- mass in **dormant** files is inside the reachable denominator and is the
  direct test of the tool's hard zero: dowsing _cannot_ recommend a dormant
  file. The **dormant-mass share** `D` = (mass in dormant files) / (reachable
  mass) is a published headline diagnostic. Tornhill's premise — dormant code
  does not hurt you — predicts `D` small. If `D` is routinely large (> 20% of
  reachable mass), the premise is weakened and the zero-cut is costing real
  capture; this feeds §8's robustness reading but is not by itself a falsifier
  (dormancy is also how healthy stable code looks).

### 4.4 What these choices do to the numbers

Stated in advance so nobody is surprised:

- Dropping the touched-files filter makes capture percentages **look smaller**
  than the old lift numbers (the denominator is the whole repository's mass).
  This is honest shrinkage, not a regression.
- Dormant monsters re-enter the population, which is precisely where the LoC
  baseline bleeds — ranking by size recommends large stable files, and with
  the restriction gone this now costs it capture. Expect the LoC-vs-hotspot
  gap to **widen** relative to the current numbers; if it does not, that is a
  genuine finding against the churn factor, not an artifact.
- Fixed menu size k = 20 (§5.1) means small repositories (200 analysable
  files) get 10% of the repo in the menu and large ones 0.5%. Oracle
  normalisation (§5.2) absorbs this for comparisons; raw capture is reported
  but never compared across repositories.
- Monorepos are evaluated whole-repo, matching the tool's current default
  output. Alternative considered: per-package cells for nx/angular-shaped
  repos (closer to a team's actual decision scope; multiplies cell count;
  shrinks populations, some below usefulness; requires a package-boundary
  convention per repo). Deferred as a variant, not silently dropped — if
  whole-repo results are weak specifically on monorepos, this variant is the
  first diagnostic to run.

---

## 5. Metrics

### 5.1 The menu

For every ranking (tool or baseline) in a cell: sort score descending, break
ties by path ascending (byte order — matches
[`run.mjs`](../benchmarks/defect-prediction/run.mjs) `liftAtK`), take the top
**k = 20**. Robustness: k = 10. The menu is treated as a _set_; §11 notes what
that assumption discards.

### 5.2 Definitions

Let `y(F)` be a proxy's realised mass for file F over the cell's outcome
window, `pop` the split-existing population, `M` a menu,
`KLoC(F)` the file's size at split in thousands of lines.

- **Capture**: `Cap(M) = Σ_{F∈M} y(F) / Σ_{F∈pop} y(F)` — the share of the
  repository's next-period cost the menu points at.
- **Oracle-normalised capture** (primary): `OCap(M) = Cap(M) / Cap(M_oracle)`
  where `M_oracle` is the top-k by realised `y` (hindsight, split-existing
  files only, same tie-break). `OCap ∈ [0,1]` is "how much of what was
  achievable at k did this menu achieve", and is comparable across cells
  because concentration differences divide out. If `Cap(M_oracle) = 0`
  (a proxy with no mass in the cell), the cell is marked insufficient for that
  proxy — published, not silently dropped.
- **Density** (co-primary): `Dens(M) = Σ_{F∈M} y(F) / Σ_{F∈M} KLoC(F)` — mass
  captured per thousand lines recommended. This is the cost side of the
  decision made first-class: a menu of five 8,000-line files may capture mass
  and still be a bad way to spend a day. Reported as a ratio to the same
  baseline's density.
- **Menu-choice metrics** (secondary, closest to the actual decision): the
  engineer reads 20 and picks 2–3, so report
  `Best3(M)` = (sum of the 3 largest `y` in M) / (sum of the 3 largest `y` in
  pop) — the menu's ceiling under a discerning picker — and
  `Mean3(M)` = 3·mean_{F∈M} y(F), normalised the same way — the menu's floor
  under an undiscerning one. Sensitive to single-file outliers (that is the
  point); never primary.

**Why capture-of-mass and not precision/recall on a binary label**: the
decision buys _amount_ of future cost addressed, not _count_ of guilty files.
Mass metrics need no threshold on `y`, so nothing like "fixed ≥ 3" has to be
invented, and heavy concentration (one whale file) flows through the metric the
way it flows through reality — whoever surfaces the whale wins the cell.
Robustness variant `y' = log(1+y)` reweights toward breadth; reported, not
primary.

### 5.3 Statistical treatment

- **Within a cell**: report point values plus the **random-menu null band**:
  the distribution of each metric over 1,000 uniform draws of k files from pop
  (seed 20260801). A menu inside its null band is indistinguishable from
  no information — this replaces significance theatre at the cell level with a
  visible floor.
- **Across cells**: per repository, take the **median over its splits** of
  Δ = metric(tool) − metric(baseline); this yields one paired difference per
  repository per baseline per metric. Across repositories, a **one-sided sign
  test** at α = 0.05 (exact binomial; with 16 repos, ≥ 12 wins ⇒ p ≈ 0.038),
  Wilcoxon signed-rank as the magnitude-aware secondary. Repositories are the
  independent units; overlapping splits never enter inference directly.
- **No cross-repository averages of ratios.** Every table lists per-repository
  values; the only aggregations are medians and win counts. The current page's
  "average lift 6.63" style number does not survive.

### 5.4 What happens to AUC and lift

They move to an appendix table generated by the retained
`benchmarks/defect-prediction` code, run once per release for continuity with
the published history, clearly labelled as answering a different question
("can the score order files by a convention-dependent binary label"). They are
excluded from all decision rules and from the falsification conditions. Using
a standard metric _because_ it is standard was one of the ways the current
evaluation went wrong; this is the explicit non-use.

### 5.5 Stability diagnostic

Median Jaccard overlap of consecutive splits' menus, per repository. Not a
quality metric — a menu may legitimately evolve — but a **workflow** metric: a
list that reshuffles wholesale each quarter cannot support a standing
refactoring plan, and extreme instability with passing capture metrics means
the capture is luck. Published always; feeds F4 (§8).

---

## 6. Baselines

The rule for inclusion: **what would a sceptical engineer type in five minutes
instead of installing the tool** — the cheap and embarrassing-to-lose-to set —
plus the ceilings that make numbers interpretable.

| ID                                                                                         | Ranking                                                                                               | Answers                                                                                     | Cost to compute                                                                         |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| B0                                                                                         | 1,000 random menus (seeded)                                                                           | the no-information floor / null band                                                        | trivial                                                                                 |
| B1                                                                                         | LoC descending                                                                                        | `wc -l \| sort` — is size enough? (famously hard to beat; nearly tied under the old design) | trivial                                                                                 |
| B2                                                                                         | churn descending (12 mo CU count)                                                                     | `git log \| sort \| uniq -c` — is frequency enough?                                         | trivial                                                                                 |
| B3                                                                                         | recency-weighted churn, half-life 30 d: `Σ_c 0.5^{Δt_c/30d}`                                          | "the file that annoyed someone most recently" — the mechanical shadow of gut feeling        | trivial                                                                                 |
| B4                                                                                         | **persistence**: rank by the _same outcome proxy_ realised over the input window (e.g. past P3b mass) | "what hurt last year" — the autoregressive forecast every practitioner implicitly uses      | one timeline slice                                                                      |
| B5                                                                                         | complexity-only (cognitive; LoC-complexity duplicates B1)                                             | is the other factor enough alone?                                                           | from tool output                                                                        |
| B6                                                                                         | _(optional)_ linter warning count at split                                                            | the literal "work down the linter list" alternative                                         | **expensive** — running a linter at historical revisions across repos is an environment |
| swamp; approximated by B5/B1; implement only if a cheap eslint-at-rev harness materialises |
| —                                                                                          | oracle: top-k by realised y                                                                           | the ceiling; denominator of OCap                                                            | trivial                                                                                 |

**B4 is the baseline most likely to be embarrassing** and is mandatory. The
hotspot formula is itself close to a persistence forecast of attention; if it
cannot beat naive persistence _of the outcome proxy itself_, the honest
recommendation to users is a 30-line script, not this tool. That sentence
appears in §8 as a falsifier.

The engineer's remaining real alternative — gut feeling — is not in git.
Tier 3 (§10) is the only honest way to compare against it; no mechanical
strawman will be labelled "gut feeling" in any published table.

---

## 7. The sub-claim: complexity predicts "one attempt is not enough"

The published page already leans on this reading ("a simple file gets fixed
once and stays fixed"). It is currently an interpretation of two lift numbers;
it deserves a direct test, because if true it justifies the _multiplication_ at
the heart of the formula (frequency × per-attempt excess ≈ expected rework),
and if false the complexity factor is decoration on a churn ranking.

**Design (cross-sectional, no forecasting split needed):**

- **Unit**: the _episode_ (§3.3 P3a), drawn from the last 36 months of each
  repository's timeline. A **fix episode** is one whose first CU carries the
  strict-or-loose fix label (§3.2); the label here only _selects_ episodes,
  it does not score files, so its convention-dependence is less corrosive —
  but still report both with-label and all-episodes variants.
- **Outcome**: `attempts(e)` = number of CUs in the episode (1 = done in one).
- **Predictors**, measured at the nearest quarterly snapshot **before** the
  episode start (reusing §4.2's grid; staleness ≤ ~45 days, disclosed):
  - `cx_density = cognitive / max(LoC, 1)` — complexity _density_, not raw
    complexity. Raw complexity is nearly collinear with size, and the
    sub-claim is only interesting if it is not "big files take more attempts"
    restated. This choice is the crux of the test.
  - controls: `log1p(LoC)`, `log1p(churn_12m)`.
- **Primary implementation (no stats library needed)**: within each repository,
  stratify episodes by tercile of LoC × tercile of churn (9 strata); within
  each stratum, compare median `attempts` and the share of episodes with
  `attempts ≥ 2` between the top and bottom tercile of `cx_density`. The
  repository "supports the sub-claim" if the top tercile shows more multi-
  attempt episodes in a majority of populated strata. Aggregate across
  repositories by sign test, as in §5.3.
- **Refinement (optional)**: negative-binomial regression of `attempts − 1`
  on the standardised predictors, per repository; report the `cx_density`
  incidence-rate ratio. Nice for the paper; the stratified version decides.
- **The contrast that makes it a test of the sub-claim and not of complexity
  in general**: run the identical analysis with outcome = _episode initiation
  count per file_ (how often trouble starts). The sub-claim predicts
  `cx_density` matters for **attempts** and much less for **initiation**. If
  it predicts both equally, complexity is a general trouble proxy (fine, but a
  different claim); if neither, see F2.

**Failure modes**: episode segmentation at g = 14 d is arbitrary (robustness:
7 / 30); commit-batching habits shift `attempts` (first-parent CUs mitigate);
file-level complexity is a blunt stand-in for the function actually edited —
a function-level version via the tool's AST layer is the natural upgrade and is
out of scope here.

---

## 8. Falsification conditions

Written before any number from the new harness exists. The spec (§2–§7 and
Appendix A) is frozen by commit before the first full run; the results page
links to the frozen revision. Changing a parameter after seeing results means
re-running everything and saying so.

**F1 — the ranking is not worth using.** For the primary proxy (P3b, T = 12 mo,
k = 20): against **each** of B1 (size), B2 (churn), B4 (persistence), the tool
must **win**, where winning one baseline means: sign-test victory across
repositories (α = 0.05, §5.3) on OCap with median relative Dens loss no worse
than −10%, **or** the same with OCap and Dens swapped. Failing against **any**
of the three ⇒ the falsifier fires: the published conclusion becomes "use
`wc -l` / `git log | uniq -c` / last year's rework list instead", naming which
baseline won. There is no partial credit for beating random.

**F2 — the sub-claim is false.** If §7's stratified contrast fails the sign
test across repositories (or succeeds equally for initiation, meaning the
"one attempt" framing adds nothing over "complex files have more trouble"),
the sub-claim is withdrawn from all published material, including the
"whether one fix will be enough" paragraph on the validation page.

**F3 — the result is not robust.** F1's verdict must survive the robustness
grid (Appendix A: T = 6/12 mo, W = 14/30/60 d, strict/loose P2, k = 10/20,
log-mass variant). A verdict that flips under any grid cell is reported as
**not robust** and treated, for adoption claims, as if F1 fired. This is the
institutional memory of the two-implementations-two-conclusions incident.

**F4 — the workflow claim fails even if prediction works.** If the median
adjacent-split menu Jaccard (§5.5) is below 0.2 while F1 passes, the published
guidance must say the list is volatile and per-quarter re-runs are mandatory —
the "standing refactoring backlog" framing is dropped.

**8.4 Claim templates.** If Tier 1 passes everything:
_"On N public repositories, the top-20 concentrated X× more of the following
year's short-lived-line rework per recommended KLoC than ranking by size,
churn, or last year's rework."_ — permitted.
_"Using dowsing improves refactoring ROI"_ — **not permitted at any Tier 1
outcome**; that sentence needs Tier 3. The README's current defect-framed
claim (`README.md` line 30) is rewritten to the template above or removed,
whichever the numbers support.

---

## 9. Tier 2 — did historical refactorings pay? (descriptive only)

C4 (effectiveness) has no experiment in the history, but the history does
contain _interventions someone chose_: refactor-labelled work. This tier is
explicitly **descriptive** — selection effects are fatal to causal reading and
are named in the output header.

- **Event**: a CU with subject matching `^refactor(\([^)]*\))?!?:` where file F
  receives ≥ 100 changed lines and is among the CU's top-3 files by changed
  lines. **[convention]** — repos that do not label refactors contribute
  nothing.
- **Outcome**: F's P3b mass per 90-day bucket, from 12 months before to 12
  months after the event.
- **Comparison**: matched controls from the same repository — same input-window
  churn decile, LoC decile, and pre-period P3b decile, no refactor event within
  ±6 months. Report the two trajectories (event study with visible pre-trends).
- **Reading**: if refactored files' rework drops relative to matched controls
  _and_ pre-trends were parallel, that is _consistent with_ effectiveness. It
  is never reported as an effect size, because the selection story ("teams
  refactor what they know they will keep working in, right before planned
  work") predicts the same picture. Regression to the mean is partially
  handled by matching on pre-period heat; "partially" is the honest word.

Cost: reuses the timeline; adds matching, which is a page of code. Value:
plausibility narrative and a place where a _negative_ result (refactors
followed by no rework change anywhere) would genuinely hurt the tool's story —
so it is not decorative.

---

## 10. Tier 3 — what repository history cannot answer

Stated plainly, per the brief: **the following are not measurable from git,
and no amount of harness engineering changes that.**

1. **The counterfactual (C4)**: whether refactoring the recommended file
   _causes_ lower future cost. History contains no assignment mechanism.
2. **Gut feeling (C5's other half)**: the engineer's own alternative choice is
   recorded nowhere.
3. **Effort in human time**: commits carry timestamps, not hours. Per-touch
   friction in wall-clock terms is invisible (P5 review latency is a faint,
   culture-contaminated echo).
4. **Deterred work**: pain that prevents commits — the file people route
   around, the feature not attempted — leaves _no trace at all_ in any
   activity-based measure, and an activity-based scorer is structurally blind
   to it (§11).

Designs that would reach them, in ascending cost:

- **T3a — decision journal on the dogfooding project** (実プロジェクト A,
  anonymised as established). At each real refactoring decision: freeze the
  menu, record what was chosen and why (menu pick or override), run
  `dowsing diff` before/after (the tool already ships the effect probe —
  [00-vision.md](./00-vision.md)'s closing-the-loop principle), and 90 days
  later compare P3b in chosen vs unchosen menu files. n will be tiny and
  self-selected; the value is longitudinal accumulation and the discipline of
  pre-registered picks. Cost: near zero beyond habit.
- **T3b — blinded maintainer panel.** For ~6 subject repositories, recruit 1–2
  maintainers each. Show three anonymised top-10 lists (tool / B4 / B3, order
  randomised), ask: "rank these lists by where refactoring effort would pay;
  mark any file you know to be a tar pit, and any whose presence is absurd."
  Measures perceived validity against the people who hold the ground truth in
  their heads — the only accessible instrument for construct validity of
  "pain". Cost: recruiting and goodwill; a published protocol + anonymised
  responses keep it reproducible in spirit if not in sample.
- **T3c — the real experiment.** Teams randomised to tool-guided vs
  self-chosen refactoring targets for a quarter; outcomes = lead time and
  escaped-defect counts on the touched areas. Out of reach for this project
  today; stated so nobody mistakes Tier 1 for it. If the tool grows an
  organisational user, this is the study to propose.

---

## 11. Limitations of this design

- **Every proxy is commit-shaped.** All panel members live in the same medium
  (CU activity). The shared blind spot: cost that manifests as avoidance,
  fear, reading time, or on-call pain without edits. A file can be the most
  expensive thing in the codebase and dormant. The dormant-mass diagnostic
  (§4.3) bounds one corner of this; T3b is the only probe that reaches the
  rest. Any published summary must carry this sentence in some form.
- **The file is the unit.** Cross-file pain — coupling, ripple changes, the
  architecture being wrong — is invisible to a per-file ranking and to this
  per-file evaluation. The tool's own coupling metrics exist but are a
  different product surface with their own (future) validation question.
- **Rework ≠ regret.** P3b counts fast iteration as cost; a healthy team doing
  trunk-based development reworks lines constantly and cheaply. Comparisons
  between rankings inside one repository are insulated (both menus face the
  same culture); absolute masses are not comparable across repositories and
  are never presented as such.
- **The menu is treated as a set.** Real engineers read ranked lists top-down
  and anchor on the first plausible entry; order and explanation quality
  matter and are unmeasured here.
- **OSS convention monoculture.** All subject repositories are popular OSS
  TS projects (§0's nest incident shows how much convention varies even
  there). Mitigations: proxy panel weighted toward convention-free members;
  repository expansion with the selection rule and **4-repo sealed holdout**
  in Appendix A (chosen when the spec freezes, never run during formula
  iteration, reported once at release); T3a covers one private repository.
  Residual: private-codebase behaviour is unknown, and said so.
- **Better is possible.** Function-level rework attribution (the tool has the
  AST layer), issue-tracker-linked labels on the repos where linkage is dense,
  and a proper survival model for line lifetimes are all upgrades. None blocks
  shipping this design; each is listed so its absence is a choice, not an
  oversight.

---

## 12. Implementation hardening

The two-implementations problem (§0, point 4) is a spec problem. The cure is
executable definitions.

### 12.1 Golden fixture repository

A deterministic script builds a small synthetic git repository with planted
facts: a rename chain; a file split; a bystander fix CU (1 line here, 40
there); a bot author; a formatter sweep touching 40% of files; a fix episode
of 3 CUs inside 14 days; a dormant monster; a line added and deleted within
W; a line added and deleted at W+1 days. Expected values of P1–P4 per file,
every menu metric, and every diagnostic are **hand-computed in the fixture's
own test file**. CI runs the full harness against the fixture; any definitional
drift fails loudly. Every future ambiguity found in real data becomes a new
planted fact. No numbers ship from a harness whose fixture test is red.

### 12.2 Determinism and pinning

- `repos.json` grows per-repo **pinned SHAs**: the tip used, plus resolved
  split revisions per split date, written on first resolution and never
  re-resolved (upstream force-pushes and history edits otherwise shift
  results).
- All iteration orders sorted; the only randomness is the seeded null band;
  no wall-clock reads anywhere in the pipeline.
- Every results artifact embeds: spec revision (git SHA of this document's
  freeze commit), harness version, CLI version, repo SHAs, parameter registry
  hash. Two artifacts with equal headers must be byte-identical.

### 12.3 Two-stage architecture (why re-runs are cheap)

- **Stage 1 — timeline extraction** (expensive, formula-independent): one
  chronological first-parent pass per repository → cached per-CU records
  (files touched, line-share weights, labels, exclusion flags) and the
  line-age event stream. Keyed by (repo SHA, spec revision). Angular-scale ≈
  minutes; full 16-repo extraction is an hours-scale one-time cost after
  cloning.
- **Stage 2 — scoring** (cheap, formula-dependent): rankings in, report out.
  A ranking is any map file→score at a split; the tool's ranking enters
  through `dowsing analyze --json` at the split worktree (the retained
  drive-the-CLI rule); baselines are computed from the same analyze output
  plus timeline slices. Changing the formula re-runs Stage 2 only — the
  point of having the harness, per the brief, is that this loop is minutes,
  not days.

### 12.4 Diagnostics-first reporting

Every cell's report prints, **before any metric**: CU count, merge-commit
share (merge-style regime), bot/sweep exclusion counts, per-label coverage
with degeneracy flags, population size, dormant share, born/unreachable mass
share, test-glob share of each menu. Degenerate cells are visible, never
silently absent — the nest lesson institutionalised.

---

## 13. Implementation checklist

1. Fixture builder + hand-computed expectations (§12.1) — **first**, it is the
   spec's test.
2. Timeline extractor: first-parent walk, rename chains, exclusions,
   line-age events (§2, §3.3), cached (§12.3).
3. Proxy accumulators P1–P4 over window slices; per-cell diagnostics (§12.4).
4. Menu builder + metrics OCap/Dens/Best3/Mean3 + null band (§5).
5. Baselines B0–B5, oracle; persistence from timeline slices (§6).
6. Cell grid (quarterly splits × repos), repo-level aggregation, sign tests
   (§4, §5.3).
7. Sub-claim stratified contrast (§7).
8. Robustness grid runner + falsifier evaluation, printed verbatim (§8).
9. Repository expansion + sealed holdout selection, SHAs pinned (App. A).
10. Tier 2 event study (§9). Optional: P5, B6.
11. Rewrite `site/metrics/validation.md` (and ja/zh) from the new artifacts;
    requalify `README.md:30`; retire old numbers to the appendix (§5.4).

---

## Appendix A. Parameter registry

Primary values are pre-registered; the robustness grid is exhaustive, not
illustrative. Anything not in this table is not a free parameter.

| Parameter            | Primary                                                                                                                                                                                                                                                    | Robustness                              | Where |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ----- |
| Input window         | 12 mo (tool default)                                                                                                                                                                                                                                       | —                                       | §2    |
| Outcome horizon T    | 12 mo                                                                                                                                                                                                                                                      | 6 mo                                    | §4.2  |
| Split cadence        | quarterly, ≥ 4, target 8                                                                                                                                                                                                                                   | —                                       | §4.2  |
| Menu size k          | 20                                                                                                                                                                                                                                                         | 10                                      | §5.1  |
| Rework age W         | 30 d                                                                                                                                                                                                                                                       | 14 d, 60 d                              | §3.3  |
| Episode gap g        | 14 d                                                                                                                                                                                                                                                       | 7 d, 30 d                               | §3.3  |
| Newborn exclusion    | first 14 d of file                                                                                                                                                                                                                                         | —                                       | §3.3  |
| Sweep guard          | > 30% of population in one CU                                                                                                                                                                                                                              | 10%, 50%                                | §2.2  |
| P2 strict label      | `^(fix\|hotfix)(\([^)]*\))?!?:` (ci)                                                                                                                                                                                                                       | loose: `\bfix(es\|ed\|ing)?\b\|\bbug\b` | §3.2  |
| P2 coverage band     | 2%–50% of CUs                                                                                                                                                                                                                                              | —                                       | §3.2  |
| Refactor event       | `^refactor…` + ≥ 100 lines + top-3 file                                                                                                                                                                                                                    | —                                       | §9    |
| Mass transform       | raw                                                                                                                                                                                                                                                        | log(1+y)                                | §5.2  |
| Null band            | 1,000 draws, seed 20260801                                                                                                                                                                                                                                 | —                                       | §5.3  |
| Sign test            | one-sided, α = 0.05, repo medians                                                                                                                                                                                                                          | Wilcoxon secondary                      | §5.3  |
| Dens tolerance in F1 | −10% median relative                                                                                                                                                                                                                                       | —                                       | §8    |
| Jaccard floor F4     | 0.2                                                                                                                                                                                                                                                        | —                                       | §8    |
| Repositories         | current 8 (`repos.json`) + expansion to 16: GitHub TS repos, ≥ 5k stars, ≥ 3 yr history, ≥ 400 first-parent CUs/yr, not a fork, active through the last outcome window; stratify to include ≥ 3 application-type codebases (not only libraries/frameworks) | —                                       | §11   |
| Sealed holdout       | 4 of the 16, chosen at spec freeze, run only for release claims                                                                                                                                                                                            | —                                       | §11   |

Selection of the 8 additions is mechanical from the criteria at freeze time;
exclusions (e.g. vendored-heavy repos) are listed with one-line reasons in
`repos.json`.

---

## Addendum — first implementation (2026-08-01)

The Tier-1 harness now exists at
[`benchmarks/decision-value`](../benchmarks/decision-value). Deviations from
and additions to the spec above, discovered during implementation and pinned
by the golden fixture:

1. **`--ignore-blank-lines` dropped from P3b** (§3.3 amended in place). That
   flag hides count-_changing_ edits, which desynchronises every later hunk
   position in the line-age map. Instead diffs use `-w` alone and blank lines
   are tracked positionally with a flag: they occupy positions but never count
   as births, deaths, or visible change. A commit whose visible non-blank
   change is empty is the format-only case and touches nothing.
2. **Revert CUs are excluded from the fix labels** (P2) and counted only in
   P4 — `Revert "fix(...)"` would otherwise match the loose label and credit
   the revert as a fix.
3. **Sweep guard gains a 3-file floor** (`>30% of tracked files AND ≥3
files`), so 3-file repositories (and the fixture) don't classify ordinary
   commits as sweeps.
4. **Short-history variants** (user requirement: the tool should degrade
   gracefully on young repositories and on repositories whose hotspots were
   already fixed): Stage 2 scores `hotspot_w6`, `hotspot_w3` (6- and 3-month
   input windows) and `hotspot_decay90` (exponentially decayed churn,
   half-life 90 d — no window cliff, faster forgetting of already-fixed
   files) alongside the shipped 12-month window. All stay in the simple
   product family; no conditional formulas were added, matching the
   simplicity constraint.
5. **Import/fan-in signal deferred.** `dowsing analyze --json` currently
   exposes a package-level graph but no per-file dependency degree, so no
   fan-in ranking is scored yet. The harness is ranking-agnostic (ranking in,
   report out — §12.3), so the variant costs nothing to add once the tool
   emits per-file fan-in.
6. **Tercile stratification is rank-based**, not value-based: a third of real
   populations share `cognitive = 0`, which collapses value-based tercile
   boundaries (discovered on vite, where the initiation contrast lost every
   stratum to the tie).
7. **Sub-claim exposure windows**: episode-initiation rates count only fix
   episodes starting within 92 days of their predictor split, so every split
   contributes a uniform exposure window (§7's contrast would otherwise mix
   3-month and 12-month exposures).
8. **First run scope**: 4 quarterly splits (2024-11-01 … 2025-08-01), the
   original 8 repositories, full-CLI populations (`dowsing analyze` at every
   split — vite confirms timeline and analyze populations agree file-for-file,
   with menu Jaccard 0.90 between shipped and recomputed scores). Repository
   expansion to 16 + the sealed holdout remains open (§13 item 9).
9. **Spec dv2 (2026-08-01, after the first run)**: the Known-contaminant
   finding below produced a filter in both tool and harness. Bot detection
   now also catches bracket-less machine accounts (names ending in a
   standalone `-bot`/`_bot`/`.bot` token; email local parts ending in
   `-bot`/`-robot` — observed: storybook-bot, Angular Robot; substring
   matches deliberately rejected, `stevenprobot@gmail.com` is a person), and
   a **value-only bump CU** — every hunk pairing deletions to additions that
   are identical once string literals and standalone numbers are placeholder-
   normalised — is excluded like a sweep (§2.2 as amended). The tool's side
   is the AST `value-only` verdict (docs/04 §C-2). Golden-fixture facts
   added: a storybook-bot-style bump (caught twice: bot AND bump) and a
   human-run bump (caught by content alone). `results.json` still reflects
   dv1; timeline caches self-invalidate on the SPEC bump, so the next run
   re-extracts. Expected effect is confined to storybook cells (the churn /
   persistence baselines lose the two version files); the F1 verdict is not
   expected to move — the density loss vs churn was 8/8 repositories with or
   without them.

### First results (2026-08-01, 8 repositories × 4 splits, results.json)

The verdicts below are what the pre-registered rules produced. They are
unflattering, which is what §8 said the design must be able to say.

- **F1 FIRED.** On the primary combo (P3b W30, T=12 m, k=20) the shipped
  ranking beats none of the three trivial baselines under the win rule.
  vs LoC it is directionally ahead (OCap 5/8 repos, Dens 6/8, median relative
  ΔOCap +31%, ΔDens +61%) but not significant at n=8. vs churn-only it adds
  **no capture** (OCap 3/8) and **loses density in 8/8 repositories** — the
  size factor pulls larger files into the menu without capturing more rework.
  vs persistence: OCap 4/8, Dens 1/8. The cross-proxy panel (P1, P2l, P3a,
  P4) confirms this is systematic, not a P3b quirk: against churn, Dens is
  0/8 on every activity proxy. The one place the product wins a panel member
  outright is **P4 reverts vs persistence (5/6 on both metrics)**.
- **F3: the F1 failure is robust** across the whole grid (T ∈ {6,12},
  W ∈ {14,30,60}, k ∈ {10,20}). One consistent sub-pattern: at **k=10 the
  tool does beat LoC significantly** in every grid row — the top of the list
  is where the product earns its keep vs size, echoing the old lift-vs-AUC
  contrast — but it still never beats churn or persistence.
- **F2: the sub-claim is not supported.** Attempts-contrast positive in 4/6
  usable repos (p=0.34), and the initiation contrast is of comparable or
  larger magnitude in most repos (e.g. playwright +0.008 attempts vs +0.076
  initiation). Complexity density predicts trouble _starting_ at least as
  much as trouble _persisting_, which contradicts the distinctive prediction.
  Per the rule, the "complexity tells you whether one fix is enough" reading
  is withdrawn from published material until something re-establishes it.
- **F4 passed**: menus are stable (median adjacent Jaccard 0.38–0.90, floor
  0.2), so the workflow framing survives.
- **Variant ordering** (median OCap across repos, primary combo):
  recency-weighted churn 0.244 > hotspot_w3 0.231 ≈ hotspot_w6 ≈
  hotspot_decay90 0.228 > shipped hotspot (12 m) 0.210 > cognitive 0.162.
  Every shorter-memory variant beats the shipped 12-month window — supporting
  the short-history/already-fixed concern that motivated them — and plain
  recency churn with **no complexity factor at all** tops the table. Per the
  tuning warning in `benchmarks/defect-prediction/README.md`, this ranking of
  variants is a hypothesis to justify mechanistically and confirm on held-out
  repositories, not a licence to reweight.
- **Known contaminant, named**: storybook's churn/persistence "wins" are
  partly release automation — `code/core/src/common/versions.ts` and
  `manager-api/version.ts` are auto-bumped every release (127 and 111
  first-parent commits in the study window, authored by `storybook-bot`,
  which the `[bot]`-bracket convention missed) and their rewritten lines
  count as P3b rework (§3.3's stated failure mode, observed). At the time of
  this run neither the tool's churn nor the harness filtered value-bump
  automation. Removing the two files would not flip the panel-wide
  conclusion (the density loss vs churn is 8/8 everywhere), but the instance
  argued for a generated/automation filter in both tool and harness —
  **since shipped as spec dv2** (item 9 above; tool side: widened bot
  patterns + the AST `value-only` verdict, docs/04 §C-2). The numbers in
  this section are the dv1 numbers.
- **Premise diagnostics**: dormant-mass share is 1–9% in active repos —
  Tornhill's "dormant code doesn't hurt you" holds there — but **41.8% in
  nest**: on slow-moving repositories the hard zero writes off nearly half
  the future rework. Born-file mass (unreachable by any split-time ranking)
  reaches 60% on playwright, 43% on storybook, 36% on angular: a large
  fraction of next-year cost cannot be pointed at by _any_ file ranking,
  which bounds every claim this tool can make. Strict-fix label coverage is
  degenerate in 4/8 repositories (vue 76%, nx 57%, nest 1.6%, storybook 0%),
  in both directions — vindication for not resting the evaluation on P2.

Implications for the formula (to be tested against the mechanism, then on
held-out repos, before any reweighting ships): the size factor's cost side is
real; a menu-level fix (surface size as a _cost display_ rather than a score
multiplier, or evaluate density-aware selection) fits the decision framing
better than another exponent tweak. The shipped 12-month window is the worst
of the tested memories; a decayed churn (90 d half-life) is the simplest
same-family replacement. Both moves stay inside the "simple formulas only"
constraint.

### Second run (2026-08-01 v2 — value-bump filter in, decomposed metrics probed)

Re-run with the improved CLI (value-only bump exclusion, bracket-less bot
detection) and four new rankings built from the decomposed metrics.

- **The storybook contamination is resolved, and the verdict survives the
  cleanup.** 372 bump CUs are now excluded there; the churn baseline's OCap
  fell from 0.885–0.935 (version-file artifact) to 0.144–0.489, and the
  shipped ranking's own OCap rose (0.03–0.07 → 0.195–0.473). On the cleaned
  data **F1 still fires**: vs churn, OCap 4/8 and density 1/8 — the size
  factor's cost problem was never the contamination's fault.
- **Predictive validity of the decomposed metrics: measured, negative.**
  Used alone as forecasting rankings (T=12 m, k=20), none beats churn or
  persistence on future rework (p3b30) or future shotgun-edit mass (p6wide);
  every sign test fails. Median OCap on p3b30 / p6wide: amp 0.019 / 0.307,
  chronic 0.136 / 0.446, dependents 0.036 / 0.260, transitive 0.006 / 0.079,
  vs churn 0.284 / 0.460 and persist(p6wide) 0.588. Amplification's own
  target outcome is best predicted by its trivial persistence. This is the
  empirical confirmation of the framing shipped with the metrics: they are
  **observations of the current window and exposure measures, not
  forecasts**, and the product must not present them otherwise (docs/04
  §B-2/§B-3 updated with the same numbers).
- Product consequence landed the same day: the hotspots table is ordered by
  change frequency with size as a cost column; the composite score is a
  trailing continuity column.
