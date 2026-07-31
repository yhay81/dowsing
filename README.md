# dowsing

> **Behavioral code analysis for TypeScript monorepos.** It crosses your git history with your code structure and points at the few places worth your time.

📖 **[dowsing.yhay81.com](https://dowsing.yhay81.com/)** · [日本語](./README.ja.md) · [简体中文](https://dowsing.yhay81.com/zh/)

Technical debt is infinite; your time is not. dowsing answers one question: **where do you fix things so it pays off most?**

```bash
npx -y dowsing
```

Run it in a TypeScript monorepo with git history. There is nothing to configure, no `node_modules` to install in the target repo, and no network or model calls — it reads git history and your TS sources, nothing else.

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

- **Assumes you can't fix everything.** Only code that is both changed often and complex gets ranked. Complex code nobody touches is left alone — fixing it pays nothing. Validated on 8 mature TypeScript repositories (vue, jest, vite, playwright, nx, angular, …; 202,604 commits): top-ranked files were **14.4× more likely than average to become chronic bug sites** — fixed three or more times over the following year. Change frequency alone already gets 12.2×; multiplying by complexity is what adds the rest, which suggests complexity predicts not _whether_ a file breaks but _whether one fix is enough_ ([method, caveats, and the runs where it lost](https://dowsing.yhay81.com/metrics/validation)).
- **Treats package boundaries as first-class.** It reads pnpm / bun / npm / yarn workspaces and Turborepo / Nx / Vite+ directly, which is how it finds packages that always change together **while having no dependency between them** — coupling a dependency graph cannot see.
- **Publishes every formula.** A Code Health score breaks down to which smell cost how many points, with function names and line numbers. Thresholds and weights are labelled as the hypotheses they are, and you can calibrate them per repository.
- **Verifies that change frequency is real.** A git line diff cannot tell whether meaning changed; dowsing compares the AST of each revision to separate real edits from renames, reformatting, and comment-only churn.
- **Measures whether the fix helped.** A ranking is a prediction. `dowsing diff <base>` re-measures both revisions and reports how complexity actually moved — for a human commit, an agent's refactor, or a PR in CI.

## Commands

| Command               | What it does                                                          |
| --------------------- | --------------------------------------------------------------------- |
| `dowsing analyze`     | Analyse the workspace, write `.dowsing/dowsing.json`, print a summary |
| `dowsing hotspots`    | The hotspot ranking on its own                                        |
| `dowsing coupling`    | Change coupling (`--hidden` for pairs with no dependency)             |
| `dowsing why <a> <b>` | Why two packages change together, down to the file pairs              |
| `dowsing health`      | Code Health, with the deductions that produced it                     |
| `dowsing knowledge`   | Ownership and bus factor, per package                                 |
| `dowsing report`      | A single self-contained HTML report                                   |
| `dowsing check`       | CI quality gate — non-zero exit on threshold violations               |
| `dowsing diff <base>` | Risk of what a PR touches, plus the complexity delta it caused        |

Every option is in `dowsing --help` and the [CLI reference](https://dowsing.yhay81.com/reference/cli). Results are cached in `.dowsing/cache`, keyed by HEAD, working-tree state, and options, so repeated calls in one session are instant.

## For coding agents

dowsing does not edit your code. It tells an agent **where to look**, and measures whether the change helped. There is no MCP server: an agent can already run a CLI, and every command speaks `--json`.

```bash
dowsing --help    # the source of truth: commands, output shapes, exit codes, caching
```

The optional [Agent Skill](./skills/dowsing/SKILL.md) carries what `--help` cannot — how to read the numbers, and what not to claim from them (don't propose a file whose score is 0; never use bus factor to judge a person).

```bash
gh skill install yhay81/dowsing dowsing --agent claude-code --scope user
```

A Skill only reaches agents belonging to whoever installed it. To reach **every** agent that works in a repository, whatever the host:

```bash
npx -y dowsing init    # appends a dowsing section to AGENTS.md
```

See [Coding agents](https://dowsing.yhay81.com/guide/agents), or point an agent at [install-agent.md](https://dowsing.yhay81.com/install-agent.md) and let it install itself.

## CI

```bash
dowsing check --min-file-health 3 --sarif dowsing.sarif  # quality gate + Code Scanning
dowsing diff origin/main --markdown                      # PR comment: risk + complexity delta
```

Workflow templates are in [templates/github-actions/](./templates/github-actions/).

> ⚠️ **`fetch-depth: 0` is required.** dowsing computes change frequency from git history; with a shallow clone, churn, hotspots, and coupling all break. It detects and reports this, but the numbers are not usable.

`check` **verifies nothing by default** — only thresholds you name explicitly. Measure where you are first, then start from a level you can actually pass, and tighten as things improve.

## Requirements

Node.js `^22.18.0 || >=24.11.0`, a git repository with real history, and TypeScript / TSX sources. Works on pnpm / bun / npm / yarn workspaces, Nx, Turborepo, and Vite+ — and on single-package repositories too.

## Design notes

`docs/` records **why** this tool is shaped the way it is, including the parts that were built and then deleted. It is a design log, not a manual.

- [docs/00-vision.md](./docs/00-vision.md) — the bets, and what is deliberately out of scope
- [docs/04-metrics.md](./docs/04-metrics.md) — every formula, threshold, and the validation data
- [docs/10-roadmap.md](./docs/10-roadmap.md) — each phase with its measured result

## Contributing

Development uses [Vite+](https://viteplus.dev/) (`vp`) and pnpm.

```bash
pnpm install
pnpm run check    # format, lint, typecheck (oxfmt / oxlint / tsgolint)
pnpm run build
pnpm run test
```

Behaviour changes need a changeset (`pnpm run changeset`). See [AGENTS.md](./AGENTS.md) for the pitfalls specific to this repository.

## License

[MIT](./LICENSE)
