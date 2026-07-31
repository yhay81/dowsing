# 05. アーキテクチャ

> システム構成・データモデル・解析パイプライン。技術選定の詳細は [06-stack.md](./06-stack.md)。

## 設計の柱

0. **3層構造**（[00-vision.md](./00-vision.md) の「2026年の前提」に対応）:
   - **レイヤ1 = シグナル収集**（決定的・高速・式を全公開）: git履歴 × 構文AST × 型グラフ × パッケージグラフ → メトリクス。
   - **レイヤ2 = 診断**（LLM・上位候補のみ）: hotspot 上位 N 件について「なぜ危険か / どう直すか / 見積もり」を Claude API で生成。所見として分離。
   - **レイヤ3 = 実行と検証**（エージェント閉ループ）: 修正を Claude Code / Agent SDK に委任し、tsc・テストで検証、health 差分を実測。
     レイヤ1 は単体で完結し（LLM 不要で全機能動作）、レイヤ2/3 はオプトイン。
1. **コアは純粋関数的なパイプライン**: `入力（git履歴 + AST + パッケージグラフ）→ メトリクス計算 → モデル（JSON）→ 出力（CLI/MCP/レポート）`。
2. **JSON モデルを中間生成物にする**: 解析結果（`dowse.json`）を一度生成し、CLI 表示・MCP・診断・CI・レポートが**すべてそれを消費**する。再解析なしで複数の出力を出せる。
3. **3つのデータソースを疎結合に**: git mining / AST 解析 / パッケージグラフ解決 を独立モジュールにし、それぞれ単体でも使えるようにする。
4. **増分・キャッシュ可能**: git 履歴のパースは重い。コミット単位でキャッシュし、再実行を高速化（閉ループでは修正前後の差分再計測に必須）。

## モノレポ構成（dowse 自身）

```
dowse/  (pnpm workspace + Vite+)
├── packages/
│   ├── core/            # 解析エンジン（純粋ロジック、I/Oは注入）
│   │   ├── git/         # git log streaming パース、churn、coupling
│   │   ├── ast/         # ts-morph(型) + oxc(高速構文) で複雑度・依存抽出
│   │   ├── graph/       # パッケージグラフ解決（workspace 設定読み取り + dep-cruiser）
│   │   ├── metrics/     # hotspot, coupling, health, knowledge, busfactor
│   │   └── model/       # dowse.json スキーマ（zod）と集約ロジック
│   ├── agent/           # レイヤ2/3: LLM診断（Claude API）+ 閉ループ（dowse fix の実行・検証・効果実測）
│   ├── cli/             # `dowse` コマンド（commander）。analyze/hotspots/coupling/fix/report/mcp
│   ├── mcp/             # MCP サーバ（コア結果 + 診断を tool として公開）。Claude Code プラグイン/skill 同梱
│   └── web/             # （バックログ）可視化 SPA。初期は report の静的 HTML で代替
├── docs/                # 本ディレクトリ
└── examples/            # 動作確認用のサンプルモノレポ
```

## 解析パイプライン

```
┌─────────────┐   ┌──────────────┐   ┌──────────────────┐
│ 1. Discover │──▶│ 2. Collect   │──▶│ 3. Compute       │──▶ 4. Emit
└─────────────┘   └──────────────┘   └──────────────────┘
```

### 1. Discover（ワークスペース発見）

- `pnpm-workspace.yaml` / `package.json#workspaces` / `nx.json` / `turbo.json` を読み、**パッケージ一覧と境界**を確定。
  bun は npm/yarn と同じ `package.json#workspaces` を使うので、ロックファイル・`bunfig.toml`・`packageManager` で区別する。
  タスクランナーは turbo.json / nx.json に加えて、依存に `vite-plus` があれば Vite+ と判定する。
- 各パッケージの `tsconfig.json`（paths/references）を収集。
- 解析対象ファイル集合（`.ts/.tsx`、`node_modules`/`dist`/generated 除外）を確定。

### 2. Collect（生データ収集）— 3ソース並列

- **git**: `git log --all --no-merges -z --numstat --no-renames --pretty=...` を**1回 streaming 実行**し、コミット×ファイルの churn・author・日付を取得。`.mailmap` 適用、bot/整形コミット除外。
- **AST**: 高速構文パス（oxc）で全ファイルの LoC/cyclomatic/cognitive/関数境界/import を抽出。深掘りが要る箇所のみ型解析パス（ts-morph）。
- **graph**: dependency-cruiser の `cruise()` でファイル/モジュール依存グラフ、workspace 設定からパッケージ依存グラフを構築。

### 3. Compute（メトリクス計算）

- file 粒度でメトリクス計算 → package/workspace へ LoC 重み付き集約。
- coupling・knowledge・bus factor を file/package 両粒度で計算。
- **型依存 × 共変更**を突き合わせて「隠れた結合」を導出。

### 4. Emit（出力）

- `dowse.json`（正規モデル）を書き出す。
- CLI: テーブル/サマリ表示。
- MCP: `dowse.json` を tool 経由で公開（エージェントが第一の消費者）。
- Report: データ埋め込み単一 HTML を生成。（SPA はバックログ）
- CI: 閾値違反で exit code、PR コメント（後期）。

### 5. Diagnose（レイヤ2、オプトイン）

- hotspot 上位 N 件のみ、コード本体 + メトリクス内訳を Claude API に渡し、構造化出力で診断を得る:
  `{ whyRisky, refactorPlan: Step[], estimatedEffort, risks }`。
- 結果は `dowse.json` の `diagnoses` に追記。決定的メトリクスとは別フィールドで、CLI/MCP では「LLM 所見」と明示して表示。
- コストは N とモデル選択で固定化。API キーはユーザー持ち込み（BYOK）。

### 6. Fix & Verify（レイヤ3、オプトイン）

- `dowse fix <target>`: 診断の refactorPlan を添えて Claude Code / Agent SDK に修正を委任。
- 検証: ブランチ上で `tsc` + テストを実行。失敗したらその旨を正直に報告（自動リトライは上限付き）。
- 効果実測: 対象範囲の complexity / health を再計測し、修正前後の差分を `fixReport` として出力。PR 本文に添付。
- 安全弁: dry-run デフォルト、diff サイズ上限、承認モード。

## データモデル（dowse.json スキーマ概略）

```ts
type DowseReport = {
  meta: { generatedAt, repoRoot, since, until, commitCount, toolVersion, config }
  workspace: { packages: PackageId[]; packageGraph: Edge[] }
  packages: Record<PackageId, {
    path, files: FileId[],
    metrics: { hotspot, health, loc, busFactor, minorContributors, age },
    ownership: { mainDeveloper, distribution: Record<Author, number> },
    coupling: { toPackage: PackageId, degree, shared, hidden: boolean }[],
  }>
  files: Record<FileId, {
    package: PackageId, loc, complexity: { cyclomatic, cognitive, indentation },
    churn: { commits, authors, firstSeen, lastChanged },
    hotspotScore, health: { score, smells: Smell[] },   // smells = 分解可能な内訳
    ownership, coupling: { to: FileId, degree, shared, hidden }[],
    functions?: FunctionMetric[],   // X-Ray（深掘り時）
  }>
  authors: Record<Author, { canonicalName, email[], commits, ownedFiles }>
  findings: Finding[]   // 「hotspot かつ bus factor 1」等の合成インサイト
  diagnoses?: Record<FileId | PackageId, {   // レイヤ2（LLM所見。決定的メトリクスと分離）
    whyRisky, refactorPlan: Step[], estimatedEffort, risks, model, generatedAt
  }>
  fixReports?: {        // レイヤ3（閉ループの実測結果）
    target, branch, pr?, verified: { typecheck, tests },
    before: { complexity, health }, after: { complexity, health }, delta
  }[]
}
```

- スキーマは **zod** で定義し、バージョン番号を持たせる（後方互換のため）。
- `Smell[]` により health スコアの完全な分解表示を保証。

## I/O 注入とテスト容易性

- `core` は git/fs を**直接触らず**、`GitReader` / `FileSystem` インタフェースを注入される。
- これにより、固定の git ログ・固定の AST でユニットテスト可能（メトリクスの正しさを再現テストできる）。
- coupling/bus factor 等は**既知の入力→既知の出力**のゴールデンテストを用意（[02-foundations.md](./02-foundations.md) の式に対する検証）。

## パフォーマンス方針

- git ログは**1回の大きな streaming 呼び出し**で全履歴を取得（多数の小呼び出しを避ける）。
- 構文解析は oxc で並列バルク処理。型解析（ts-morph）は重いのでパッケージ単位でプログラムを分割し、解析後に破棄してメモリ解放。
- 大規模モノレポを想定し、各段階の進捗を `cli-progress` で表示。
- 将来: コミット単位キャッシュ（`.dowse/cache/`）で増分解析。

## 拡張点

- **メトリクスプラグイン**: 新しい smell / メトリクスを追加できるインタフェース。
- **出力フォーマッタ**: table/json/csv/sarif（CI 連携）。
- **可視化テーマ**: circle packing 以外のレイアウトを差し替え可能に。
