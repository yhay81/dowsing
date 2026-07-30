# 10. ロードマップ

> 「動くものを早く、差別化は段階的に」。各フェーズは**単体で価値が出る**ことを条件にする。
> 2026-07 改訂: エージェントファースト（MCP/skill を Phase 1 に前倒し）と閉ループ（旧非目標の昇格、Phase 4）を反映。[00-vision.md](./00-vision.md) の「2026年の前提」参照。

## 戦略の要約
1. **再現容易な土台（hotspot 等）を最速で出す**が、それは差別化でないと自覚する。
2. **MCP / Claude Code プラグインを Phase 1 から出す** — 第一の消費者はエージェント。可視化 SPA は後回し。
3. 早期に**パッケージグラフ**と**型情報**という差別化軸を1つずつ載せる。
4. 土台が固まったら**閉ループ（`yacs fix`）**で「効いたことの実測」へ — 誰もやっていない領域。
5. 各フェーズの最後に「CodeScene/repowise/fallow との差」を検証する。

## Phase 0: 足場（基盤整備）
**ゴール**: モノレポ雛形が動き、空の `yacs analyze` が通る。
- pnpm workspace + Turborepo + tsdown + Vitest + changesets の構成（[06-stack.md](./06-stack.md)）。
- `packages/core` / `cli` / `mcp` / `agent` のスケルトン（`web` は後送り、[05-architecture.md](./05-architecture.md)）。
- `yacs.json` の zod スキーマ。
- `examples/` にテスト用サンプルモノレポ。
- **競合 PoC**: repowise / fallow / @softarc/detective / code-complexity を実際の TS モノレポで動かし、出力・型情報の扱い・モノレポ精度を記録（[03-landscape.md](./03-landscape.md) の宿題）。
- **dependency-cruiser PoC**: `cruise()` でパッケージグラフが取れるか検証。
- **tsgo / `@typescript/api` PoC**: 型解析の主軸を ts-morph と tsgo（IPC 経由）のどちらに置くか、成熟度を判定（[06-stack.md](./06-stack.md)）。

**完了条件**: `yacs analyze` がワークスペースを発見しパッケージ一覧を出す。

## Phase 1: MVP — Hotspot + エージェント統合（土台 × 第一の出力面）
**ゴール**: `npx yacs` で hotspot ランキングが出て、**Claude Code から MCP 経由で聞ける**。
- **git collector**: `git log --numstat -z` streaming パース。[09-pitfalls.md](./09-pitfalls.md) のチェックリスト（mailmap, bot除外, merge除外, リネーム検出, format除外, shallow警告）を**最初から**実装。
- **AST collector（高速パス）**: oxc で LoC/cyclomatic/cognitive/関数境界。
- **hotspot メトリクス**: churn × complexity、file→package 集約。
- **CLI**: `analyze` / `hotspots`、テーブル出力、`--json`。
- **MCP サーバ（`yacs mcp`）**: 「hotspot 上位を返す」「このファイルのメトリクス内訳」を tool 化。旧 Phase 6 から前倒し。
- **Claude Code プラグイン / skill**: `/yacs` で「次に直すべき場所」を聞けるようにする。
- **ゴールデンテスト**: 固定 git ログ＋固定 AST → 既知の hotspot 出力（[02-foundations.md](./02-foundations.md) の式に対する検証）。

**完了条件**: 実在の TS モノレポで hotspot 上位が妥当に出る。Claude Code のセッション内から yacs にリスクをクエリできる。

**差別化チェック**: メトリクス自体は code-complexity と大差ない。エージェント統合の即時性で差をつけ、次フェーズで本丸へ。

## Phase 2: 差別化の核 — パッケージグラフ × 振る舞い ✅ 完了（2026-07-31）
**ゴール**: 「リスク版 affected」と change coupling。yacs の看板。
- **package graph collector**: workspace 設定（pnpm/npm/yarn/Nx/Turborepo）+ **oxc の import 情報**でパッケージ依存グラフ（宣言依存と実 import 依存を区別）。dependency-cruiser は PoC の結果、不採用（[06-stack.md](./06-stack.md)）。
- **change coupling**: file/package 両粒度。Tornhill 方式（[04-metrics.md](./04-metrics.md)）。フィルタ実装。
- **隠れた結合**: 依存グラフに辺がないのに共変更するパッケージ対を `hidden` として分類（`type-only` / `declared-only` / `obvious` と区別）。
- **findings**: 複数指標が重なった「まず見るべき場所」を根拠付きで合成。
- **CLI**: `coupling`（`--hidden` / `--files`）、`report`（単一 HTML）。MCP に `yacs_hidden_coupling` / `yacs_findings` を追加。

**完了条件**: パッケージ依存グラフ上に hotspot/coupling が載り、CLI / HTML / MCP で参照できる。**これは Nx/Turborepo にも CodeScene にもない**。

**ドッグフーディング結果**（kotobuki: 3,920 commits / 40 packages / 2,238 files, 解析 7 秒）: 隠れた結合を 8 件検出。3 つの Web アプリ（admin / doctor / patient）が相互に依存を持たないまま結合度 55–64% で共変更しており、構造に現れない結合の実例を確認。

## Phase 3: 型情報 — 隠れた結合（最も模倣困難な差別化）
**ゴール**: 型依存を取り、共変更と突き合わせて「隠れた結合」を検出。
- **AST collector（型パス）**: ts-morph または `@typescript/api`（Phase 0 の PoC 結果に従う）でシンボル/型依存グラフ。パッケージ単位でプログラム分割。
- **隠れた結合**: 「型依存にないのに高 coupling」を強調、「型リネーム由来の偽 churn」を AST diff で除外。
- **可視化**: HTML レポートの Coupling ビューに隠れた結合を重畳。MCP tool 追加。

**完了条件**: 型グラフに現れない結合を提示できる。**oxc/tree-sitter 勢が原理的にできない領域**を実証。

## Phase 4: 閉ループ — 診断と修正の実行（`yacs fix`）
**ゴール**: 計測 → LLM 診断 → エージェント修正 → 検証 → 改善幅の実測。旧非目標の昇格（[00-vision.md](./00-vision.md) 賭け 6）。
- **診断レイヤ**: 上位 N 件の hotspot だけを Claude API で深掘り。「なぜ危険か」「推奨リファクタ手順」「リスクと工数見積もり」を構造化出力で取得。決定的メトリクスと分離して「所見」として表示。
- **実行レイヤ**: `yacs fix <target>` が Claude Code / Agent SDK に修正を委任。ブランチ作成 → 修正 → `tsc` / テスト実行で検証 → PR 作成。
- **効果実測**: 修正前後で対象ファイル/パッケージの complexity / health を再計測し、**改善幅（と検証結果）をレポート**。改善しなかった場合も正直に報告する。
- **安全弁**: dry-run デフォルト、diff 上限、テスト必須、人間の承認を挟むモード。

**完了条件**: 実在のモノレポで「最 ROI の hotspot → 検証済み修正 PR + 改善幅の数値」が 1 コマンドで出る。**予測でなく実測で ROI を示せる唯一のツール**になる。

## Phase 5: 社会的分析と透明な Code Health
**ゴール**: knowledge / bus factor と、全公開・分解可能なヘルススコア。
- ownership（追加行数 deep history）、minor contributors、**パッケージ単位 bus factor**（Avelino DOA、[04-metrics.md](./04-metrics.md)）。
- smell 検出器を 3–4 個から開始し漸増。health = 10 − Σ(weight × severity)、LoC 重み集約。**smell 内訳の完全表示**、LoC ベースラインとの差分併記。
- **CLI**: `knowledge` / `health`。Knowledge Map（HTML レポート）。閉ループの効果実測は health を基準指標にする。

**完了条件**: 「このパッケージは bus factor 1」が出る。各ファイルの health が「どの smell が何点引いたか」まで追える。

## Phase 6: 統合・配布
**ゴール**: エコシステムに乗る。
- **CI 統合**: `analyze --check`、`diff <base>..<head>`、SARIF、GitHub Actions テンプレート、PR コメント（「この PR は hotspot パッケージに触れている」）。
- npm 公開（publint/attw 検証）、README、ドキュメントサイト。
- **可視化 SPA（needs 実証時のみ）**: バックログから昇格判断。

## 優先順位の根拠
- Phase 1 で「エージェントから聞ける hotspot ツール」、Phase 2 で「**モノレポ native のリスク可視化**」。ここまでで既存 OSS を一歩抜く。
- Phase 3（型情報）が**最も模倣困難**な計測面の差別化。技術的に重いので土台が固まってから。
- Phase 4（閉ループ）が**価値面の最大差別化**。Phase 1–3 の計測資産があって初めて「効果実測」が意味を持つため、この位置。
- Phase 5 は CodeScene の主要機能の透明版。parity を取りに行く。

## マイルストーンの検証軸（各フェーズ末）
- [ ] 実在の TS モノレポ（中規模）で破綻なく完走するか
- [ ] 出力が直感に合うか（既知の「やばいファイル」が上位に来るか）
- [ ] エージェント（Claude Code）から実用的に使えるか（レスポンス速度・tool の粒度）
- [ ] CodeScene / repowise / fallow と比べて何が優れ、何が劣るか
- [ ] 計算式が docs で完全に追えるか（透明性原則）

## 未決事項（ユーザー確認後に確定）
- 正式名称（yacs の確定 or 改称）
- ライセンス（MIT 推奨。repowise の AGPL に対する差別化）
- 診断レイヤの LLM コスト設計（デフォルト N 件、モデル選択、BYOK 前提か）
- `yacs fix` の実行基盤（Claude Code サブプロセス委任 vs Agent SDK 直接駆動）
- 初期ターゲットにする実モノレポ（ドッグフーディング先）
