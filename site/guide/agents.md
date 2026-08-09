---
description: "Using dowsing from a coding agent"
---

# Coding agents

dowsing is designed with **coding agents as its primary consumer**. The agent-facing interface came before the human-facing tables and reports, not after.

## Why agents first

When CodeScene was designed, the assumption was that a tech lead reads a dashboard. Today an agent like Claude Code decides what to change and then does it.

An agent does not need a warning that says "this file is complex". It needs **checkable observations**: which files historically change together with the one it is editing (with the commits as evidence), what a file exposes if changed, whether a change frequency is real or rename noise. dowsing returns those as structured data and leaves the judgement to the agent — deliberately. Its own [validation](/metrics/validation) showed that pre-combining the numbers into a score added nothing; decomposed evidence is what survived.

## There is no MCP server

dowsing shipped one in Phase 1 and removed it on 2026-07-31. Every tool it exposed was one-to-one with a CLI subcommand, and an agent can already run a CLI. Keeping both meant maintaining two surfaces for the same thing, while MCP tool definitions sit in the context window for a tool used once or twice per session.

What is left is smaller and reaches further:

```bash
dowsing --help
```

That output is the source of truth: the command list and options, followed by the things a command table cannot express — what dowsing needs from your repository, the shape of its output, exit codes, and how caching behaves. There is no separate `--agent-help`; an agent reaches for `--help` anyway, and a second flag would only duplicate the command list and drift from it.

Every command takes `--json`, so an agent reads data rather than formatted tables.

## Install the Agent Skill

The CLI works by itself. The optional [Agent Skill](https://github.com/yhay81/dowsing/tree/main/skills/dowsing) lets a compatible agent discover when to reach for dowsing, and — more importantly — how to read what comes back.

```bash
gh skill install yhay81/dowsing dowsing --agent claude-code --scope user
```

Replace `claude-code` with your host: `codex`, `cursor`, `github-copilot`, `opencode`, `cline`, `kiro-cli`, or `windsurf`. To have an agent install it for you, point it at [install-agent.md](https://dowsing.yhay81.com/install-agent.md).

The skill deliberately contains no flags — those live in `--help`, so the skill cannot go stale when the CLI changes. What it does carry is interpretation:

- **The most-changed table is ordered by plain change frequency** — the trailing `score` is a demoted legacy composite and must never be presented as "where to fix for most payoff"
- **Treat a co-change warning as a question, not an instruction** — open the partner file, decide, and cite the receipt commits when acting on it
- **Say "no static importer found", never "unused"** — aliases, dynamic imports, and external consumers are invisible to static resolution
- **Do not propose a file with zero commits on complexity alone** — nobody touches it, so there is no return
- **Always confirm hidden coupling with `dowsing why`** — duplicated code and a deliberate protocol look identical in the numbers
- **Do not take churn at face value** — a low `effectiveRatio` means renames inflated it
- **Always present health with its breakdown** — "health 4.9" alone is not actionable
- **Frame bus factor as risk, not as a judgement of a person**

## Tell the repository, not just your host

A Skill is installed per host, so it only reaches agents belonging to whoever installed it. A line in `AGENTS.md` travels with the repository instead — every agent that works in it reads that file, whatever the host, including one that has never heard of dowsing.

```bash
npx dowsing init            # appends a dowsing section to AGENTS.md
npx dowsing init --dry-run  # see what it would write first
```

Running it again updates that section instead of adding a second one.

## Before an edit: `dowsing impact`

Before an agent touches a load-bearing file, one command tells it what the file exposes.

```bash
dowsing impact src/core/structure.ts --json
```

For each export: how many files import that name, how many of those type-only (compile-time exposure, no runtime blast), and which barrels re-export it onward. A re-exporting file also counts as an importer of that name — the columns overlap, so an agent must never sum them. `import * as ns` importers are counted separately as blanket references that may reach any export.

Two phrasing rules matter more than the numbers:

- An export with no static reference route is **"no static importer found" — not "unused"**. tsconfig path aliases, dynamic imports, `import x = require()`, and consumers outside the repository are invisible to static resolution, and the unresolved-import count is printed so the gap is visible.
- The result is the exposure **if the file changes** — an input for sizing the edit, never a prediction that the file will change.

Unlike the history-backed commands, `impact` rescans the current sources on every run — no cache, no `--refresh`. Run `dowsing analyze` first and it also attaches co-change context from the history.

## Before declaring a change complete: `dowsing diff`

Fixing is the agent's job; dowsing points at where to look and then measures what happened.

```bash
dowsing diff origin/main --co-change
```

With `--co-change` (off by default; a `diff.coChange` block in the config also enables it), its `missedCoChanges` names files that historically changed in the same commit as a file the agent edited — including pairs no import connects, which grep and the module graph cannot show — each with the shared-commit counts and receipt commit hashes:

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30
```

The warning is advisory and a **question, not an instruction**: the agent should open the partner file, decide whether the change implies one there, and cite the receipts when it acts. At most three per run, silent when nothing is missed, never failing the build; a pair that intentionally diverges goes in `diff.ignoreCoChangePairs` and never returns. The warnings are opt-in for an honest reason: the pre-registered usefulness study found warned pairs received a corrective partner edit only about 1.26× as often as matched controls, short of the frozen pass bar of 2× and ≥ 40% ([the numbers](/metrics/validation)) — so an agent must not cite a warning as proof of a missed edit by itself.

The same run re-measures every changed file at both revisions and reports how complexity actually moved. It does not care who made the change — a human commit, an agent's refactor, or a PR in CI — and it reports a regression as plainly as an improvement.

## What every result carries

Analysis output includes **the conditions the analysis ran under**.

```json
{
  "meta": {
    "git": {
      "since": "12 months ago",
      "commitCount": 3920,
      "exclusions": { "merges": 6, "bots": 0, "formatOnly": 1 },
      "shallow": false
    }
  },
  "config": { "complexity": "loc" }
}
```

This exists so that an agent does not report "it was changed 255 times" but "255 times in the last 12 months, excluding merges and bots".

## Repeated calls are cheap

The first analysis of a large repository takes a few seconds. The result is cached under `.dowsing/cache`, keyed by HEAD, working-tree state, and the analysis options — so `hotspots`, then `coupling`, then `why` in the same session answer instantly.

A cache hit is announced on stderr rather than passed off as a fresh run. After a large change, pass `--refresh`. The exception is `impact`, which rescans the current sources on every run and takes no cache flags.
