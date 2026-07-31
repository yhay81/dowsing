# 06. 技術選定

> 2026-06 時点の調査に基づく推奨。**実装着手時にバージョン・メンテ状況を再確認すること**（ESM 化や Rust ツールチェーン移行が急速に進行中）。

## 2026年の前提（横断トレンド）

- **Rust ツールチェーンの主導**: パーサ/バンドラ/リンタが oxc/Rolldown/SWC/oxlint/Biome に移行。ただし「単一ファイル同期パースは TypeScript 純正が最速級」で、優位は**大量ファイルの並列処理**で出る。
- **ESM-only の一斉進行**: commander v15, yargs v18, ora, open, get-port, vite 等が ESM-only。**dowse は ESM + Node 22+ 前提で設計**。
- **TypeScript ネイティブ移植（tsgo / TS7）**: 2026-07 時点で TypeScript 7.0.2 が公開済み。ただし後述の PoC のとおり **`typescript` パッケージはネイティブバイナリのみで JS API を持たない**（`createProgram` も `createSourceFile` も存在しない）。プログラマティックな型解析用の公式 API `@typescript/api` は **npm 未公開**。**型解析が必要なら現状 ts-morph 一択**。
- **エージェントハーネスの成熟**: Claude Agent SDK / MCP がコーディングエージェントの標準基盤になり、「修正の実行」は自前実装不要のコモディティになった（→ [00-vision.md](./00-vision.md) 賭け 6）。

## 実装言語の決定 — TypeScript（Rust/Go は不採用、2026-07 決定）

コア〜オーケストレーションは **TypeScript** で書く。検討の記録:

| 選択肢                                | 判定 | 理由                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **フル Rust**                         | ❌   | 最大の差別化「型グラフ × 共変更」に TS 型チェッカーが必須だが、実用段階の Rust 製 TS 型チェッカーが存在しない（stc 停止、Ezno 実験段階）。性能が要る構文解析は oxc-parser（Rust + napi）で既に Rust の速度を享受できるため、フル Rust の利得が薄い。                                                                                                                                                                                                                                                                          |
| **フル Go**                           | ❌   | tsgo（TS7）が Go 製なので直接リンクできれば最有力だったが、**tsgo の Go パッケージは `internal/` に閉じており、Microsoft は公開 Go API の提供に否定的**（Discussion #481）。外部利用はコミュニティフォーク（buke/typescript-go-internal, Zzzen/typescript-go の use-at-your-own-risk パス）頼みで、差別化の核を非公式フォークに賭けるのは危険。さらに公式サポート経路 `@typescript/api` は **JS/TS から IPC で Go コンパイラを使う**設計なので、**TS のままでも tsgo の速度は手に入る**。Claude Agent SDK も TS/Python のみ。 |
| **TypeScript + Rust/Go 製ライブラリ** | ✅   | 差別化ロジック（型解析・メトリクス・閉ループのオーケストレーション）を TS で書き、性能は oxc-parser（Rust）・将来 tsgo（Go, IPC）から「借りる」。`npx` 配布・TS 開発者コミュニティとの親和性も最大。                                                                                                                                                                                                                                                                                                                          |

**再評価トリガー**（いずれかが起きたら見直す）:

- Microsoft が tsgo の公式 Go API を出す → 解析エンジン（レイヤ1）の Go 化を検討（turbo 方式: Go バイナリを npm で配布 + TS オーケストレーション）。
- 自前 TS コードのホットパス（例: 数百万コミット×ファイルの coupling 計算）がプロファイルで支配的になる → その一箇所だけ napi-rs モジュールに切り出す。

## コア解析エンジン

### パース・AST（ハイブリッド2系統）

型の正確さと構文の速度は1ライブラリで両立しない。**2系統を併用**。

- **プライマリ（型の権威）= ts-morph**（背後は TypeScript Compiler API）。シンボル解決・参照・型依存が必要な解析（**隠れた結合の検出＝差別化の核**）を担当。モノレポ対策に Project References / incremental を活用し、パッケージ単位でプログラムを分割。
- **セカンダリ（高速バルク）= oxc-parser**。型不要の構文メトリクス（LoC/複雑度/import/関数境界の数千ファイル一括走査）。**SWC でなく oxc を推す理由**: ① 最速級、② 出力が **TS-ESTree 準拠**で typescript-eslint 資産を流用可、③ production-ready。

### 型解析基盤 — **オプトイン方針**（2026-07 PoC 実施済み）

| 方式                                 | 実測・状況                                                           | 判定                |
| ------------------------------------ | -------------------------------------------------------------------- | ------------------- |
| `@typescript/api`（公式・tsgo 経由） | **npm 未公開（404）**                                                | ❌ 現時点で使用不可 |
| `typescript` 7.0.2 の JS API         | **存在しない**（ネイティブバイナリと `tsc` のみ）                    | ❌                  |
| **ts-morph 28**（TypeScript 同梱）   | 1 パッケージ 713 ファイルで **init 1.95 秒 + シンボル解決 5ms/file** | ✅ ただしオプトイン |

ts-morph は動くが、最大パッケージ 1 つで約 2 秒。全 40 パッケージに適用すると解析全体（7 秒）の数倍になる。
したがって **型解析は既定 OFF のオプトイン**とし、hotspot 上位や隠れた結合の候補など**対象を絞って**適用する
（docs/05-architecture.md の「深掘りが要る箇所のみ型解析パス」方針どおり）。

**重要**: Phase 3 の中核である「偽 churn の除外」は**型情報を必要としない**。
oxc の構文 AST を正規化ハッシュ化して比較するだけで、リネーム・整形・ファイル移動を判別できる
（[packages/core/src/ast/structure.ts](../packages/core/src/ast/structure.ts)）。
型解析が使えるようになるのを待つ必要はなかった。

### 複雑度メトリクス

- **Cyclomatic** = 自前の軽量実装（ESLint complexity 相当、classic/modified 切替）。
- **Cognitive** = `eslint-plugin-sonarjs` のアルゴリズムを再利用（**自前ゼロ実装しない**）。数値だけ欲しければ `cognitive-complexity-ts` も候補。
  - ⚠️ ライセンス注意: sonarjs 2.x+ は **SSALv1（source-available）**。旧 1.x は LGPL-3.0。再配布前に要確認。アルゴリズム参照のみなら問題は小さいが、依存として取り込む場合は精査。
- **Halstead / MI** = 任意・補助。必要なら **FTA (fta-cli, Rust+SWC, 超高速)** をサブプロセスで。**品質ゲートにしない**。

### 依存グラフ — **自前実装を採用**（2026-07 PoC 実施済み）

**結論: dependency-cruiser は不採用。oxc の module 情報から自前で構築する。**

Phase 2 の PoC（実プロジェクト A: 40 パッケージ / 2,238 ファイル）での実測:

| 方式                                            | 実測          | 判定                                     |
| ----------------------------------------------- | ------------- | ---------------------------------------- |
| dependency-cruiser 18.x                         | **18.6 秒**   | ❌ 解析全体（7 秒）の 3 倍近い追加コスト |
| oxc の `module.staticImports` / `staticExports` | **実質 0 秒** | ✅ 採用                                  |

理由:

- **すでに全ファイルを oxc でパースしている**ため、import 情報の取得は追加コストがゼロ。
- oxc は `isType` フラグを返すので、**型のみの依存と値の依存を最初から区別できる**（Phase 3 の型解析への布石）。
- パッケージ境界の判定に必要なのは「import 指定子 → ワークスペースパッケージ名」の解決だけで、dependency-cruiser のファイル単位の完全解決は過剰。
- 依存を 1 つ増やさずに済む。

実装（[packages/core/src/graph/package-graph.ts](../packages/core/src/graph/package-graph.ts)）は宣言依存（package.json）と実 import 依存の**両方**を辺として持ち、「宣言だけで import されない」= 不要依存、「import はあるが宣言がない」= phantom dependency を検出できる。

- 将来の再検討: tsconfig paths のエイリアスを多用するリポジトリで解決漏れが出た場合は **oxc-resolver** の導入を検討する。
- **madge / skott も不採用**（同じ理由: 追加コストに見合わない）。

### git 履歴

- **`git log --numstat -z` を1回 streaming 実行して自前パース**（code-maat/CodeScene の王道、最速・最堅牢）。
  ```
  git log --all --no-merges -z --numstat --no-renames \
    --pretty=format:'%x00C%x00%H%x00%aI%x00%aN%x00%aE%x00%s'
  ```
  `%aN/%aE`（mailmap 適用）。binary は `-\t-`。事前に `git commit-graph write --changed-paths` で高速化。**出力を capture せず逐次読む**（大規模で数百MB）。
- ラッパーが欲しい箇所だけ **simple-git**（活発・事実上標準）を薄く。blame は `.raw(['blame','--line-porcelain', file])`。
- **避ける**: nodegit（2020停滞・segfault地雷）、isomorphic-git（diff/numstat/blame 欠落・pure-JS で遅い）。
- 将来の in-process 化候補 = **es-git**（napi-rs+libgit2、prebuilt 同梱）をパイロット。

## CLI

- **第一候補 = commander v15**（最小ボイラープレート・依存ゼロ・成熟）。ESM + Node 22 前提なら最適。
- **型安全最重視なら @stricli/core**（Bloomberg、end-to-end 型・依存ゼロ・遅延ロード）。
- **oclif は過剰**（プラグイン拡張する大規模 CLI スイートになってから検討）。
- 出力: **picocolors**（色）+ **console-table-printer**（表）+ **cli-progress**（進捗）。多段表示が要れば **listr2**。

## 可視化（[07-visualization.md](./07-visualization.md) 参照）

> 2026-07 改訂: **静的レポート（単一 HTML）を先行**させ、インタラクティブ SPA はバックログ（需要実証後）。以下の SPA 選定は保存しておく。

- **インタラクティブ（React、バックログ）**:
  - 依存/結合グラフ = **React Flow + @dagrejs/dagre/elkjs**（数万規模になれば **sigma.js v3 + graphology**）。
  - circle packing / 内包図 = **@visx/hierarchy**（内部 d3-hierarchy）。
  - チャート = **nivo**（ヒートマップ/カレンダー）+ **Recharts**（トレンド）、または1本統一で **ECharts**。
- **静的レポート**:
  - 依存グラフ = **@hpcc-js/wasm-graphviz**（DOT→SVG、ブラウザ不要）。
  - チャート = **Observable Plot + jsdom** / **d3-node**。
  - 単一ファイル HTML = **vite-plugin-singlefile**。
- **ローカルサーバ**: **sirv + node:http + open@11**（`listen(0)` で空きポート）。データ API/ライブが要れば **Hono + @hono/node-server**。

## MCP サーバ・エージェント統合

- **MCP サーバ**: `@modelcontextprotocol/sdk`（TS）で `dowse.json` を tool として公開。「hotspot 上位を返す」「このパッケージの bus factor」「隠れた結合一覧」「診断所見」等を tool 化。**Phase 1 から実装**（エージェントが第一の消費者、[10-roadmap.md](./10-roadmap.md)）。
- **Claude Code プラグイン / skill**: `/dowse` 相当の skill と MCP 設定を同梱し、インストール一発でセッション内から使えるようにする。

## LLM 診断・閉ループ（レイヤ2/3）— **Claude Code CLI 委任を採用**（2026-07 PoC 実施済み）

| 方式                                                         | 判定              | 理由                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------ | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Code CLI 委任**（`claude -p --output-format json`） | ✅ **採用**       | ユーザーが既に認証済みで **API キーの追加設定が不要**（zero-friction 原則）。**実行コストが JSON で返る**（`total_cost_usd`）— ROI を主張するツールにとって必須。`--permission-mode` で副作用を制御でき、ユーザーの既存の権限設定・MCP にそのまま乗れる。 |
| Claude Agent SDK（`@anthropic-ai/claude-agent-sdk`）         | ⭕ 将来の選択肢   | ライブラリとして細かく制御できるが、CLI ツールという形態では CLI 委任の利点（既存認証・コスト取得）が上回る。dowse を他アプリに組み込む場合に再検討。                                                                                                     |
| Anthropic SDK 直接（`@anthropic-ai/sdk`）                    | ⭕ フォールバック | Claude Code がない環境（CI）向け。`ANTHROPIC_API_KEY` があれば診断は可能。ただし**修正実行にはファイル編集・コマンド実行のハーネスが必要**なので、レイヤ3 は CLI 前提。                                                                                   |

実装上の要点:

- **診断のプロンプトにファイル本文を埋め込まない**。パスだけ渡してエージェントに読ませる。
  埋め込むとプロンプトが肥大してターン上限に達し（`error_max_turns`）、切り詰めも必要になる。
- **検証はエージェント任せにしない**。dowse 側で `tsc` / テストを直接実行し、終了コードで判定する。
  「直った」という自己申告を根拠にしない（正直さの原則）。
- 出力の `subtype` に失敗理由（`error_max_turns` 等）が入るので必ず拾う。
- ⚠️ この領域は変化が速い。実装時に CLI のオプションと出力形状を再確認すること。

## dowse 自身のビルド構成

**2026-07 改定**: 個別に組み合わせていたツール群を **Vite+**（`vp`）に統合した。
Vite+ は Vite / Vitest / Rolldown / tsdown / Oxlint / Oxfmt / タスクランナーを
1 つのテスト済みスタックとして配布し、バージョンの噛み合わせを自前で管理しなくて
よくなる（MIT・VoidZero）。

パッケージマネージャは一度 bun に移したが **pnpm に戻した**。Vite+ は 4 つとも
サポートするが、**検出できないときに倒す既定が pnpm** であり、`vite` を
`@voidzero-dev/vite-plus-core` に向けるエイリアスや catalog 連携も pnpm 前提の
記述が最も手厚い（`vp migrate` が `pnpm-workspace.yaml` に `overrides` と
`peerDependencyRules` を書く）。素の速さより、**標準の経路から外れないこと**を採った。

| 役割             | 採用                                   | 理由                                                                         |
| ---------------- | -------------------------------------- | ---------------------------------------------------------------------------- |
| package manager  | **pnpm**（catalog）                    | Vite+ の既定であり、標準の経路から外れない。catalog で版を一元管理           |
| ツールチェーン   | **Vite+ (`vp`)**                       | 下記をまとめて面倒を見る。個別バージョンの整合を自分で取らなくてよい         |
| task runner      | `vp run`（Vite Task）                  | 自動の入出力追跡でキャッシュが効く。Turborepo の `dependsOn` 相当も持つ      |
| バンドラ         | `vp pack`（tsdown / Rolldown+Oxc）     | 設定は `vite.config.ts` の `pack` ブロックに集約                             |
| 出力             | 原則 **ESM-only**                      | Node 22/24 が require(esm) 対応。dual hazard 回避                            |
| Lint             | `vp lint`（Oxlint + tsgolint）         | **型ありリント**。tsgolint は TypeScript Go 実装で、tsc 相当の型検査も兼ねる |
| Format           | `vp fmt`（Oxfmt）                      | Prettier 互換。`printWidth: 80` で既存コードに合わせている                   |
| Test             | `vp test`（Vitest）                    | import は `vite-plus/test` から。Vite+ が版を固定するので二重管理が起きない  |
| ドキュメント     | **VitePress 2**（Vite 8 系）           | Vite 8 に乗るので Vite+ と同じ土俵。Vite+ 自身のドキュメントも VitePress     |
| ドキュメント配信 | **Cloudflare Workers**（静的アセット） | dowse.yhay81.com。2026 の推奨は Pages でなく Workers 側                      |
| versioning       | **changesets**（fixed 運用）           | 下記「バージョニング方針」                                                   |
| 公開前検証       | **publint + attw**                     | exports/型解決の正しさを CI 検証                                             |

型チェックが `tsc -p` から `vp check` の tsgolint 経路になったのが実質的な変化。
型ありリント（`typeAware` + `typeCheck`）を有効にした初回で、
`analyzeSource` の実バグを 1 件検出している（[09-pitfalls.md](./09-pitfalls.md) #10）。

### バージョニング方針

- **4 パッケージは fixed（連動）**。`dowse` / `@dowse/core` / `@dowse/agent` /
  `@dowse/mcp` は 1 つの製品として出す。`@dowse/core` 単体に用は無く、
  独立採番すると「dowse 1.2.0 が使う core は 0.8.1」という対応表が必要になる。
- **`meta.toolVersion` はビルド時定数にしない**。自身の package.json から
  実行時に読む（`packages/cli/src/version.ts`）。定数だと更新漏れでレポートが
  出自を偽り、`dowse diff` のバージョン跨ぎ比較が信用できなくなる。
- **`schemaVersion` は toolVersion と別管理**。`dowse.json` の形が非互換に
  変わったときだけ上げる。0 のあいだは互換保証なし。
- **1.0 の条件**: `schemaVersion` を 1 に固定できること。すなわち閾値と重みを
  実データで検証し終えていること（[04-metrics.md](./04-metrics.md) の値は
  すべて仮説として公開している）。それまでは 0.x のまま。
- 公開は **npm Trusted Publishing (OIDC)**。長期トークンを置かず、
  provenance が自動で付く。

## 主要リスク・要再検証

- sonarjs のライセンス（SSALv1）と依存方針。
- tsgo / oxc 型解析の成熟度（型解析の主軸を将来差し替えるか）。`@typescript/api` の安定化状況は Phase 0 で PoC。
- ts-morph のバス係数（メンテナ 1 名）。Compiler API 直書きへのフォールバック余地を残す。
- dependency-cruiser がモノレポのパッケージグラフを期待通り出せるか（PoC 必須）。
- Claude Agent SDK / MCP SDK の API 変化速度（レイヤ3 の実装形態は Phase 4 着手時に PoC で確定）。
- LLM 診断のコスト・再現性（既定 OFF / 上位 N 件限定 / BYOK で緩和。決定的レイヤだけで完結する原則を崩さない）。
