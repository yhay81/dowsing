---
layout: home

hero:
  name: dowsing
  text: What only your git history knows
  tagline: Behavioral code analysis for TypeScript monorepos. It reads your git history through an AST lens — which files change together with no import between them, which of those a change left untouched, and what a change actually did to complexity.
  actions:
    - theme: brand
      text: Get started
      link: /guide/quick-start
    - theme: alt
      text: What is dowsing?
      link: /guide/what-is-dowsing
    - theme: alt
      text: GitHub
      link: https://github.com/yhay81/dowsing

features:
  - title: Catches the coupling no tool can see
    details: The copied twin file, the implicit protocol, the config that moves in lockstep — none of it has an import edge, so grep, the module graph, and nx affected are all blind to it. dowsing diff --co-change warns when you change one side and not the other, with the past commits as evidence — opt-in, because its own pre-registered study said the signal is weak, and the numbers are published.
  - title: Symbol-level blast radius, before you edit
    details: dowsing impact decomposes a file's reach by export — which name is imported by how many files, how many type-only (compile-time exposure only), which barrels carry it onward. The exposure if you change it, not a prediction that you will.
  - title: Monorepos and package boundaries are first-class
    details: It reads pnpm / bun / npm / yarn workspaces and Turborepo / Nx / Vite+ directly, and analyses on top of the package graph. That is how it finds packages that always change together while having no dependency between them.
  - title: Verifies that change frequency is real
    details: A git line diff cannot tell whether meaning changed. dowsing compares the AST of each revision to separate real edits from renames, reformatting, value bumps, and comment-only churn.
  - title: Tests its own advice, and says when it loses
    details: The original hotspot score was put under a pre-registered falsification harness and failed to beat its own churn input — so dowsing no longer sells a composite score. Every formula, and every negative result, is published.
  - title: Built for coding agents
    details: One --help page is the whole interface, every command speaks JSON, and an optional Agent Skill teaches your agent how to read the numbers — and what not to claim from them. No MCP server to register.
---

## Thirty seconds

```bash
npx dowsing diff origin/main --co-change
```

Run it in a TypeScript repo with git history. There is nothing to configure.

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30

📉 Measured complexity (base → head):
  cognitive -41 / cyclomatic -18 / LoC -212
```

Every warning is a falsifiable claim with the commits that back it — never a score. Capped at three per run, silent when nothing is missed, never fails the build; mute a pair once in `dowsing.config.ts` and it stays muted. The twin warnings are opt-in by their own evidence: the [pre-registered study](/metrics/validation) found the signal weaker than its frozen pass bar, so dowsing presents them as checkable history, not as missed-edit detection.

## How it differs

[CodeScene](https://codescene.com/) created this category. dowsing keeps its central insight — **not all code is equal** — and aims at the places where a general-purpose tool is structurally weak.

|                  | CodeScene                          | dowsing                                          |
| ---------------- | ---------------------------------- | ------------------------------------------------ |
| Monorepos        | Retrofitted as folders             | **Package graph is first-class**                 |
| Score provenance | Formulas and thresholds are closed | **Fully published — including negative results** |
| Churn quality    | Admits renames inflate it          | **AST comparison removes false churn**           |
| Symbol reach     | Not modelled                       | **Per-export blast radius from TS modules**      |
| Missed edits     | Not modelled                       | **Co-change twin warnings with receipt commits** |
| Languages        | 39                                 | TS/TSX only — that is where the edge comes from  |
| Price            | Paid, per active author            | MIT                                              |

If your codebase spans many languages, CodeScene is the better fit. dowsing trades breadth for precision on TypeScript monorepos.
