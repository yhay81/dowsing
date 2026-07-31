---
name: dowsing
description: Use when deciding what to refactor or improve first — "where should I start", "what are this repository's hotspots", "where is the technical debt costing us most". Ranks files by git change frequency x complexity. Also use when assessing the blast radius of a change, or the risk of someone leaving the team.
---

# dowsing — behavioral code analysis

Answers "with the time we actually have, where do we fix things so it pays off most?"
Rather than working through every static-analysis warning, invest in code that is
**changed often AND complex**.

## Using it

1. Check whether `dowsing` is installed (`command -v dowsing`). If not, `npx -y dowsing` works.
2. **`dowsing --help` is the source of truth** for commands, options, output shapes,
   exit codes, and caching behaviour. This skill deliberately contains no flags — they
   would go stale the moment the CLI changes. Do not write options from memory: read
   `dowsing --help`, and `dowsing <command> --help` for a specific command.
3. Every command supports `--json`. Read the data, not the formatted tables.
4. Results are cached in `.dowsing/cache`. With the same HEAD and options a repeat call
   is instant, so running `hotspots`, then `coupling`, then `why` is cheap. After a large
   change, pass `--refresh`.

The substance of this skill is the **interpretation** below. How to read what comes
back matters more than how to invoke it.

## Reading the numbers

- `score = rank(change frequency) x rank(complexity)`, in 0–1. Only files high on both
  reach the top.
- **A complex file scoring 0 is one nobody touches** — a poor refactoring target. Do not
  propose it.
- **Do not take churn at face value.** If `effectiveRatio` from churn verification is
  below 0.8, that frequency was inflated by renames or reformatting. Report "230 of 255
  changes were substantive", not "changed 255 times".
- **Hidden coupling is a warning about fragility.** Repeated co-changes with no edge in
  the dependency graph mean fixing one side may break the other. When a package is being
  changed, prompt the user to check its counterpart. `degree` is 2·|A∩B| / (|A|+|B|).
- **A low degree with many shared commits still matters.** Busy packages have large
  denominators, which drags degree down. "They changed together 90 times" is not
  dismissible at 26%. Lower the threshold to surface those.
- Always pair a coupling report with `dowsing why`, so you can say **which files actually
  change together**. An abstract warning is not actionable.
- **Never present health without its breakdown.** "health 4.9" alone cannot be acted on.
  Use `health --file <path>` to show which function costs how many points. If the gap to
  `locBaselineScore` is small, that health score is mostly file length in disguise — say
  no more than "this file is large".
- **Frame bus factor as risk, never as a judgement of a person.** Not "this person is a
  bottleneck" but "knowledge of this package is concentrated, and it becomes hard to
  maintain if its maintainer moves on". **Never use it to evaluate an individual** — do
  not rank developers by name.
- Output carries `meta.git`: the number of excluded commits (merge, bot, format-only) and
  the time window. Report results with those conditions attached.
- With a shallow clone, churn, hotspots, and coupling are all broken. If
  `meta.git.shallow` is true, do not trust the numbers; ask for a full clone.

## After refactoring

**dowsing does not edit code.** Fixing is your job. Its role is to show where before,
and to measure whether it helped after.

Once you have made a change, run `dowsing diff <base>` for the complexity delta. Report
it even when it did not improve — "cognitive complexity went up by 12" is a valid result.
The hotspot ranking is a **prediction**; only a measurement tells you whether it worked.

## Where the numbers come from

Every formula, threshold, and weight is published at <https://dowsing.yhay81.com/metrics/>,
with the validation data — including the cases where the ranking lost to plain lines of
code — at <https://dowsing.yhay81.com/metrics/validation>. When asked what a number means,
answer from there. Say plainly that **the thresholds are hypotheses** and are meant to be
calibrated per project.
