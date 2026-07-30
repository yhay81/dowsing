# 08. CLI 設計

> CLI ファースト。インストールから最初の洞察まで1コマンド。技術は commander v15（[06-stack.md](./06-stack.md)）。

## 設計原則
- **ゼロコンフィグで動く**: `npx yacs` だけでカレントのモノレポを解析し、要約を出す。
- **設定で深まる**: `yacs.config.ts` で閾値・除外・重みを上書き。
- **合成可能**: `--json` で機械可読出力。Unix 哲学（パイプ可能）。
- **正直な出力**: 除外したコミット数・サンプリングした旨・閾値が仮説である旨を表示。

## コマンド体系

```
yacs <command> [options]

  analyze     モノレポを解析し yacs.json を生成、要約を表示（デフォルト）
  serve       解析 → ローカルサーバ起動 → ブラウザで可視化
  report      解析 → 静的レポート（HTML/SVG/MD）を生成
  hotspots    hotspot ランキングだけを素早く表示
  coupling    change coupling / 隠れた結合を表示
  knowledge   ownership / bus factor / knowledge map を表示
  health      Code Health（透明版）と smell 内訳を表示
  mcp         MCP サーバとして起動（stdio）
  diff        2リビジョン間の変化（health 低下・新規 hotspot）を表示 ※CI向け・後期
```

## 主要オプション（共通）
```
--cwd <path>          解析対象のルート（既定: カレント）
--since <date|ref>    git 履歴の開始（既定: 12 months ago）
--until <date|ref>    git 履歴の終了
--package <glob>      対象パッケージを絞る（モノレポ）
--complexity <type>   loc|cyclomatic|cognitive（既定: loc）
--json                JSON を stdout に出力
--out <path>          yacs.json の出力先（既定: .yacs/yacs.json）
--config <path>       設定ファイル
--no-color            色を無効化
--top <n>             ランキングの表示件数
```

## 体験フロー（想定）

```console
$ npx yacs
yacs v0.1.0 — behavioral code analysis for TS monorepos

  Discovering workspace... 14 packages, 1,203 files (.ts/.tsx)
  Reading git history (since 2025-06-15)... 3,841 commits
    excluded: 312 merge, 47 bot, 18 format-only commits
  Parsing AST (oxc)... ████████████████ 1,203/1,203
  Building package graph (dependency-cruiser)... done
  Computing metrics... done

  ⚠ Top findings (where to look first):
  ┌───┬──────────────────────────┬─────────┬────────┬───────────┐
  │ # │ target                   │ hotspot │ health │ risk note │
  ├───┼──────────────────────────┼─────────┼────────┼───────────┤
  │ 1 │ packages/api/src/orders… │   98pct │   3.1  │ bus=1 ⚠   │
  │ 2 │ packages/ui (package)    │   91pct │   4.0  │ 3 hidden  │
  │ 3 │ packages/core/auth.ts    │   88pct │   2.8  │ declining │
  └───┴──────────────────────────┴─────────┴────────┴───────────┘

  Next: `yacs serve` to explore, `yacs report` for a shareable HTML.
  All formulas: see docs/04-metrics.md
```

## 設定ファイル（`yacs.config.ts`）
```ts
import { defineConfig } from 'yacs'

export default defineConfig({
  since: '12 months ago',
  exclude: ['**/*.generated.ts', '**/dist/**'],
  ignoreCommits: { authors: [/\[bot\]$/], messages: [/^chore: format/] },
  complexity: 'cognitive',
  thresholds: {        // すべて公開・上書き可（docs/04-metrics.md）
    cyclomaticWarning: 10,
    cognitiveWarning: 15,
    couplingMinShared: 5,
    couplingMinDegree: 0.3,
    maxChangesetSize: 50,
  },
  health: {            // Code Health の重み（透明版）
    weights: { complexMethod: 1.0, deepNesting: 0.8, largeFile: 0.5 },
  },
})
```

## 終了コードと CI 連携
- `yacs analyze --check` で閾値違反時に非ゼロ終了（quality gate）。
- `--format sarif` で GitHub Code Scanning へ（後期）。
- `yacs diff <base>..<head> --check` で「新規 hotspot / health 低下」を PR でブロック（後期）。

## MCP（`yacs mcp`）
- stdio で MCP サーバ起動。公開する tool（案）:
  - `yacs_hotspots(top, package?)` — hotspot 上位
  - `yacs_package_risk(package)` — 指定パッケージの health/bus factor/coupling
  - `yacs_hidden_coupling(package?)` — 型依存にない共変更
  - `yacs_findings()` — 合成インサイト
- Claude Code / Codex 等がコードベースのリスクを対話的にクエリできる。**competitive parity（fallow/repowise が保有）**。

## ヘルプ・発見性
- `yacs --help` は要約。各サブコマンドに例を必ず付ける。
- 初回実行時に「解析には git 履歴が必要」「shallow clone だと精度低下」を警告。
- すべての指標表示に docs リンクを併記（透明性）。
