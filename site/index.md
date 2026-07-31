---
layout: home

hero:
  name: dowsing
  text: Find where fixing pays off
  tagline: Behavioral code analysis for TypeScript monorepos. It crosses your git history with your code structure and points at the few places worth your time.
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
  - title: Assumes you can't fix everything
    details: Static analysis hands you thousands of equally-weighted warnings. dowsing surfaces only code that is both changed often and complex, and ranks it. Code that is complex but nobody touches is left alone — fixing it pays nothing.
  - title: Monorepos and package boundaries are first-class
    details: It reads pnpm / bun / npm / yarn workspaces and Turborepo / Nx / Vite+ directly, and analyses on top of the package graph. That is how it finds packages that always change together while having no dependency between them.
  - title: Every formula is published
    details: A Code Health score breaks down to which smell cost how many points, so you can recompute it by hand. Thresholds and weights are labelled as the hypotheses they are, and you can calibrate them per repository.
  - title: Verifies that change frequency is real
    details: A git line diff cannot tell whether meaning changed. dowsing compares the AST of each revision to separate real edits from renames, reformatting, and comment-only churn.
  - title: Built for coding agents
    details: One --help page is the whole interface, every command speaks JSON, and an optional Agent Skill teaches your agent how to read the numbers. No MCP server to register.
  - title: Measures whether it actually helped
    details: dowsing diff re-measures both revisions and reports how much complexity actually moved — for a human commit, an agent's refactor, or a PR in CI. Measured, not predicted.
---

## Thirty seconds

```bash
npx dowsing analyze
```

Run it in a TypeScript monorepo with git history. You get a hotspot ranking, per-package risk, and hidden coupling. There is nothing to configure.

```
⚠ Top hotspots (complexity=loc):
┌───┬────────────────────────────────┬───────┬────────┬────────┬─────────┐
│ # │ file                           │ score │   freq │     cx │ commits │
├───┼────────────────────────────────┼───────┼────────┼────────┼─────────┤
│ 1 │ services/api/src/runtime.ts    │ 0.999 │ 100pct │ 100pct │     255 │
│ 2 │ services/api/tests/db/…test.ts │ 0.997 │ 100pct │ 100pct │     128 │
└───┴────────────────────────────────┴───────┴────────┴────────┴─────────┘

🔗 Hidden coupling — packages that change together with no dependency (1):
│ @acme/admin-web │ @acme/customer-web │ 33% │ 91 │ hidden ⚠ │
```

## How it differs

[CodeScene](https://codescene.com/) created this category. dowsing keeps its central insight — **not all code is equal** — and aims at the places where a general-purpose tool is structurally weak.

|                  | CodeScene                          | dowsing                                         |
| ---------------- | ---------------------------------- | ----------------------------------------------- |
| Monorepos        | Retrofitted as folders             | **Package graph is first-class**                |
| Score provenance | Formulas and thresholds are closed | **Fully published, recomputable by hand**       |
| Churn quality    | Admits renames inflate it          | **AST comparison removes false churn**          |
| Bus factor       | Repository or file level           | **Per package**                                 |
| Fixing           | Advice only                        | **Applies, verifies, measures the delta**       |
| Languages        | 39                                 | TS/TSX only — that is where the edge comes from |
| Price            | Paid, per active author            | MIT                                             |

If your codebase spans many languages, CodeScene is the better fit. dowsing trades breadth for precision on TypeScript monorepos.
