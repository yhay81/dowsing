---
description: "Behavioral code analysis, reworked for TypeScript monorepos"
---

# What is dowsing?

## The problem it solves

In a large codebase — a monorepo especially — the coupling that hurts is the kind no structural tool can see: the copied twin file, the implicit protocol, the config that must move in lockstep. None of it has an import edge, so grep, the module graph, and `nx affected` are all blind to it.

Your git history is not. Files that must move together **do** move together, commit after commit — the coupling is already recorded, complete with evidence.

dowsing reads that history through an AST lens and tells you what only history knows: **which files change together with no import between them, which of those a change left untouched, and what a change actually did to complexity.**

## Where it comes from

Crossing code structure (static analysis) with change history (version control mining) is **behavioral code analysis**. Adam Tornhill created the field with [CodeScene](https://codescene.com/), around one insight dowsing keeps: **not all code is equal** — code you keep changing matters more than code nobody touches, and "changed often" is already written down in your git history.

It keeps that insight with one correction, learned at its own expense. The classic form of the idea is a composite hotspot score — change frequency × complexity — sold as the answer to "where do we fix things so it pays off most?". dowsing shipped exactly that, then put it under a pre-registered falsification harness — and **the composite lost to plain change frequency** ([the full record](../metrics/validation)). So dowsing no longer sells a composite score. It shows the most-changed files in plain frequency order, with size, chronicity, co-change amplification, and dependents as separate columns — observations for you or your agent to judge, not a ranking that claims to have judged for you.

## What dowsing adds

dowsing reworks that insight specifically for TypeScript monorepos.

### 1. Package boundaries are first-class

CodeScene supports 39 languages, and monorepos are retrofitted onto it as "a collection of folders". It does not understand npm/pnpm workspaces, or the package boundaries and dependency graph of Turborepo/Nx.

dowsing reads your workspace configuration directly and runs the behavioral analysis **on top of the package graph**. Everything below follows from that.

### 2. It finds hidden coupling

Two packages with no dependency between them that keep being changed in the same commit — **coupling that never appears in the structure**.

`affected` in Nx or Turborepo tells you what to rebuild; it does not see this. Looking at the dependency graph alone, you cannot find it.

A real detection:

```
@acme/admin-web ↔ @acme/customer-web   33% coupling, 91 co-changes, no dependency
```

Running `dowsing why` on that pair showed `server-api.ts` and the auth pages existing in near-identical form in both, changed together by commits like "add re-login prompt on session expiry to both web apps". Not a shared abstraction — copied code.

And because the history carries the evidence, `dowsing diff <base> --co-change` raises it at the moment it is useful — when a change touches one side of a historical pair and not the other:

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30
```

Each warning is a historical fact with the receipt commits that make it checkable in thirty seconds — not a judgement that the file needs changing. It is capped at three per run, silent when nothing is missed, and never fails the build; a pair that intentionally diverges is muted once in `dowsing.config.ts` and never flagged again.

The twin warnings are **opt-in** (`--co-change`, or a `diff.coChange` block in the config) — off by default because dowsing's own pre-registered study found warned pairs received a corrective partner edit only about 1.26× as often as matched controls, short of the frozen pass bar of 2× and ≥ 40% ([the numbers](../metrics/validation)). So dowsing offers them as checkable history with receipts, never as missed-edit detection.

### 3. Symbol-level blast radius, before you edit

`dowsing impact <file>` decomposes a file's reach **by export**: which name is imported by how many files, how many of those type-only (compile-time exposure, no runtime blast), and which barrels re-export it onward. An export with no static reference route is reported as "no static importer found" — deliberately not "unused", because path aliases, dynamic imports, and consumers outside the repository are invisible to static resolution.

It is the exposure **if** you change the file — an observation for sizing a change before making it, never a prediction that the file will change.

### 4. It checks whether change frequency is real

A git line diff **cannot tell you whether the meaning changed**. Renaming an identifier, reformatting, or editing comments all look like large diffs and inflate change frequency. CodeScene itself lists "renaming a type inflates churn" as a known weakness.

dowsing compares the **AST of each revision** to identify changes that did not alter meaning. Measured on a real repository: of 568 revisions across the top 20 hotspots, **55 (9.7%) were false churn**, and the worst file was 42% inflated.

### 5. It publishes how every number is derived — including the losses

CodeScene's Code Health keeps its formulas, thresholds, and weights closed. You cannot reproduce it, verify it, or tune it.

dowsing publishes all of it — and that includes the validation runs it lost. The falsification of its own founding score is [on this site](../metrics/validation), not buried.

```
health = 10 − Σ(weight × severity)
```

And it shows **which smell cost how many points**, down to the function name and line number. Meaning: you can recompute it by hand.

It also prints the score you would get **from lines of code alone**. If the two are close, that health score is just file length wearing a costume — and you should be able to see that for yourself.

### 6. It measures whether the fix helped

After a change lands, `dowsing diff <base>` reads every changed file at **both** revisions and reports **how much the complexity actually moved**.

```
📉 Measured complexity (base → head):
  cognitive -41 / cyclomatic -22 / LoC -111
```

Whether the refactor helped is then a measurement, not a hope. dowsing does not do the fixing — that is your agent's job, and the measurement works regardless of who made the change.

## What dowsing is not for

- **Multi-language codebases.** It is all-in on TS/TSX. For breadth, use CodeScene.
- **Repositories with no or shallow git history.** Change frequency cannot be computed, so half the tool does nothing. In CI, `fetch-depth: 0` is mandatory.
- **Predicting the future.** Its numbers are observations of the current window and conditional exposure — what is reachable _if_ this changes. Its own validation showed they do not work as forecasts, so it never presents them as one.
- **Evaluating people.** Bus factor and ownership are **risk indicators for a team**. Do not use them as a performance review. Tornhill gives the same warning.

## Next

- [Quick start](./quick-start) — run it
- [Reading the results](./reading-results) — how to interpret the output, and what to ignore
- [Why these metrics](../metrics/foundations) — the research each number comes from
