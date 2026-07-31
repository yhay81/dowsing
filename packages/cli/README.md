# dowse

**Behavioral code analysis for TypeScript monorepos.** It crosses your git history with your
code structure and points at the few places worth your time.

Full documentation: **<https://dowse.yhay81.com>**

## Thirty seconds

```bash
npx dowse analyze
```

Run it in a TypeScript monorepo with git history. You get a hotspot ranking, per-package risk,
and hidden coupling. There is nothing to configure.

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

## What it does that a linter does not

- **Assumes you can't fix everything.** Only code that is both changed often and complex gets
  ranked. Complex code nobody touches is left alone — fixing it pays nothing.
- **Treats package boundaries as first-class.** It reads pnpm / bun / npm / yarn workspaces and
  Turborepo / Nx / Vite+ directly, which is how it finds packages that always change together
  while having no dependency between them.
- **Publishes every formula.** A Code Health score breaks down to which smell cost how many
  points. Thresholds and weights are labelled as the hypotheses they are.
- **Verifies that change frequency is real.** A git line diff cannot tell whether meaning
  changed; dowse compares the AST of each revision to separate real edits from renames,
  reformatting, and comment-only churn.
- **Measures whether a fix actually helped** — applies it, verifies with your type checker and
  tests, and reports how much complexity went down.

## Commands

| Command             | What it does                                                      |
| ------------------- | ----------------------------------------------------------------- |
| `dowse analyze`     | Analyse the workspace, write `.dowse/dowse.json`, print a summary |
| `dowse hotspots`    | The hotspot ranking on its own                                    |
| `dowse coupling`    | Change coupling (`--hidden` for pairs with no dependency)         |
| `dowse why <a> <b>` | Why two packages change together                                  |
| `dowse health`      | Code Health, with the deductions that produced it                 |
| `dowse knowledge`   | Ownership and bus factor, per package                             |
| `dowse report`      | A single self-contained HTML report                               |
| `dowse diagnose`    | LLM diagnosis of the top hotspots                                 |
| `dowse fix`         | Fix, verify, and measure the delta                                |
| `dowse check`       | CI quality gate — non-zero exit on threshold violations           |
| `dowse diff <base>` | Risk of what a PR touches (`--markdown` for PR comments)          |
| `dowse mcp`         | Run the MCP server over stdio                                     |

Every option is listed in the [CLI reference](https://dowse.yhay81.com/reference/cli).

## For coding agents

```bash
claude mcp add dowse -- npx -y dowse mcp
```

That is the whole setup. From then on you can ask, inside a session: _"Where should I refactor
next?"_ or _"I'm about to change `packages/ui` — what does that touch?"_ See
[Coding agents](https://dowse.yhay81.com/guide/agents).

## Requirements

Node.js `^22.18.0 || >=24.11.0`, a git repository with real history (`fetch-depth: 0` in CI),
and TypeScript / TSX sources.

## License

MIT
