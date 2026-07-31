# dowsing — what agents need to know

## Toolchain

This repository is consolidated on **Vite+** (`vp`). Vite, Vitest, Rolldown, tsdown,
Oxlint, Oxfmt, and the task runner ship as one stack, so do not invoke the individual
tools directly. Its documentation is available locally in `node_modules/vite-plus/docs`.

The package manager is **pnpm**.

```bash
pnpm install      # install dependencies (every time you pull remote changes)
pnpm run check    # format, lint, typecheck. `vp check --fix` for the fixing variant
pnpm run build    # vp run -r build
pnpm run test     # vp run -r test
pnpm run docs     # preview the documentation site locally
```

### Things worth knowing

- **Tasks are defined in `vite.config.ts`**, not in `package.json` scripts. Tasks there
  are cached by default with inputs and outputs tracked automatically. The same name
  cannot exist in both places.
- **Import tests from `vite-plus/test`**, never from `vitest` directly — Vite+ pins the
  version, so a direct dependency installs a second copy.
- **Typechecking is tsgolint** (`vp check`). No package has a script that runs `tsc`.
- **Formatting is oxfmt with `printWidth: 80`**, matching the existing code.
- Behaviour changes need a **changeset** (`pnpm run changeset`). There is exactly one
  published package, `dowsing`; the analysis engine is an internal module under
  `packages/cli/src/core/`.
- **The repository is English.** Code comments, CLI output, tests, and docs are all in
  English. The only exceptions are `README.ja.md` and the `site/ja/` and `site/zh/`
  translations.

## Pitfalls specific to this project

- **Never write a raw NUL byte into source.** Use a `\0` escape. A literal one makes git
  treat the file as binary, `--numstat` returns `-`, and **that file's churn disappears
  entirely** — corrupting this tool's own input data.
- **AST spans are in UTF-16 code units.** Splitting with `[...source]` shifts every
  position after an emoji. Use `source.split("")`.
- **`docs/` is the design record; `site/` is user documentation.** They are different
  things and are not kept in sync. Change `docs/` when a design decision changes, and
  `site/` when usage changes.
- **English is canonical on the site.** `site/` is English, `site/ja/` and `site/zh/` are
  translations. Change all three when content changes — the structure is identical.
- The full list of pitfalls is in [docs/09-pitfalls.md](./docs/09-pitfalls.md). Read it
  before changing anything that touches git history.

## Verification

Beyond `pnpm run check` / `build` / `test`, **run the tool against itself**. That has
caught five real bugs so far.

```bash
node packages/cli/dist/bin.mjs analyze --verify-churn
```

<!-- dowsing -->

## Refactoring priorities

In this repository, use **dowsing** to decide where fixing things pays off most.
Rather than working through static-analysis warnings top to bottom, prioritise code
that is **changed often AND complex**.

```bash
npx -y dowsing hotspots --json     # ranked by change frequency x complexity
npx -y dowsing coupling --hidden   # packages that change together with no dependency
npx -y dowsing why <a> <b>         # why they change together, down to file pairs
npx -y dowsing diff origin/main    # how complexity actually moved across a change
```

- `npx -y dowsing --help` is the source of truth for commands and options. Read it
  rather than writing flags from memory.
- **Do not propose a file whose score is 0** — nobody touches it, so there is no return.
- dowsing does not edit code. You do; then `dowsing diff` measures whether it helped.
- How to read the numbers: https://dowsing.yhay81.com/guide/reading-results

<!-- dowsing -->
