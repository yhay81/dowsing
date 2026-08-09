# dowsing

> [!NOTE]
> **Status: concluded — this repository is archived (2026-08).**
> dowsing set out to answer _"where do you fix things so it pays off most?"_ and ended up doing something rarer: it put its own claims under three pre-registered studies — the composite hotspot score ([failed its falsification harness](./docs/11-validation-methodology.md)), the co-change twin warnings ([failed their usefulness study](./docs/12-rethink.md)), and an agent-in-the-loop pilot ([ceiling — no measurable effect at this repository's scale](./benchmarks/agent-loop/)) — published every negative result, and shipped the consequences of each verdict. The tool still works as documented below, but no further maintenance is planned.
> What survives: the AST structure-fingerprint engine lives on in **[noopcheck](https://github.com/yhay81/noopcheck)**, and the full validation record in [docs/](./docs/) and [benchmarks/](./benchmarks/) stands as reference for anyone building in this space. The documentation site has been retired; everything it contained is in this repository under [site/](./site/).

> **Behavioral code analysis for TypeScript monorepos.** It reads your git history through an AST lens and tells you what only history knows: which files change together with no import between them, which of those a change left untouched, and what the change actually did to complexity.

📖 **[dowsing.yhay81.com](https://dowsing.yhay81.com/)** · [日本語](./README.ja.md) · [简体中文](https://dowsing.yhay81.com/zh/)

The coupling that hurts is the kind no tool can see: the copied twin file, the implicit protocol, the config that must move in lockstep. It has no import edge, so grep, the module graph, and `nx affected` are all blind to it. Your git history is not.

```bash
npx -y dowsing diff origin/main --co-change
```

Run it in a TypeScript monorepo with git history. There is nothing to configure, no `node_modules` to install in the target repo, and no network or model calls — it reads git history and your TS sources, nothing else.

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30

📉 Measured complexity (base → head):
  cognitive -41 / cyclomatic -18 / LoC -212
```

Every warning is a falsifiable claim with the commits that back it — never a score. Capped at three per run, silent when nothing is missed, never fails the build, and muted pairs stay muted. The twin warnings are **opt-in by their own evidence**: our pre-registered study found warned pairs get a corrective partner edit only ~1.26× more often than matched controls ([the numbers are published](https://dowsing.yhay81.com/metrics/validation)), so dowsing offers them as checkable history, not as a claim that they prevent missed edits.

## What it does that a linter does not

- **Tests its own advice, and says when it loses.** The original hotspot formula was put under a pre-registered falsification harness (8 repositories × 4 split dates, scored against convention-free rework mass): it **failed to beat its own churn input on budget-efficiency**, so dowsing no longer sells a composite score. The same discipline was then applied to the co-change twin warnings — their pre-registered usefulness study came back negative, so they shipped opt-in, defaults raised to the noise-passing thresholds, numbers published. The [harness](./benchmarks/decision-value), [the verdicts, and the negative results are published](https://dowsing.yhay81.com/metrics/validation).
- **Treats package boundaries as first-class.** It reads pnpm / bun / npm / yarn workspaces and Turborepo / Nx / Vite+ directly, which is how it finds packages that always change together **while having no dependency between them** — coupling a dependency graph cannot see.
- **Publishes every formula.** A Code Health score breaks down to which smell cost how many points, with function names and line numbers. Thresholds and weights are labelled as the hypotheses they are, and you can calibrate them per repository.
- **Verifies that change frequency is real.** A git line diff cannot tell whether meaning changed; dowsing compares the AST of each revision to separate real edits from renames, reformatting, and comment-only churn.
- **Measures whether the fix helped.** A ranking is a prediction. `dowsing diff <base>` re-measures both revisions and reports how complexity actually moved — for a human commit, an agent's refactor, or a PR in CI.

## Commands

| Command               | What it does                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `dowsing analyze`     | Analyse the workspace, write `.dowsing/dowsing.json`, print a summary                                       |
| `dowsing hotspots`    | The most-changed files, ordered by change frequency                                                         |
| `dowsing coupling`    | Change coupling (`--hidden` for pairs with no dependency)                                                   |
| `dowsing why <a> <b>` | Why two packages change together, down to the file pairs                                                    |
| `dowsing impact <f>`  | Symbol-level blast radius: which export carries the reach, type-only vs runtime, and the barrels onward     |
| `dowsing health`      | Code Health, with the deductions that produced it                                                           |
| `dowsing knowledge`   | Ownership and bus factor, per package                                                                       |
| `dowsing report`      | A single self-contained HTML report                                                                         |
| `dowsing backtest`    | Measure the co-change warning's precision on THIS repo's history, before opting in                          |
| `dowsing check`       | CI quality gate — non-zero exit on threshold violations                                                     |
| `dowsing diff <base>` | Missed co-change twins (with receipt commits), risk of what a PR touches, and the measured complexity delta |

Every option is in `dowsing --help` and the [CLI reference](https://dowsing.yhay81.com/reference/cli). History-backed commands cache their analysis in `.dowsing/cache`, keyed by HEAD, working-tree state, and options, so repeated calls in one session are instant (`impact` rescans the current sources on every run instead).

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
