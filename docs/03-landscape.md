# 03. 競合・OSS ランドスケープと空白地帯

> 調査日 2026-06。我々は CodeScene が解いた問題を「より良く解く」ことを目指すので、差別化ポイント＝**空白地帯**の特定が目的。

## エグゼクティブサマリ

1. **「git log + 複雑度」の振る舞い分析（hotspot/coupling/age/knowledge map）は低コストで再現可能**＝それ自体は差別化にならない。code-complexity / fallow / repowise / @softarc/detective が既にやっている。
2. CodeScene で**真に模倣困難**なのは (a) Code Health の式・閾値（非公開・Java のみ検証）、(b) ACE（AI auto-refactor、10万件の教師データ）、(c) 39言語の成熟パーサ、の3点のみ。
3. **空白は実在するが、当初想定より狭い**。下記の「最接近する3ツール」がすでに部分的に占有している。**TS 型情報・パッケージグラフ・モノレポ native・DX のいずれかで明確に上回る必要がある**。
4. **JS/TS は CodeScene が最も投資している領域**（Full Support + X-Ray、ACE 初対応言語）。汎用 Code Health 精度で正面勝負は最強地点での衝突 → **土俵を「TS 型 × モノレポ × 透明性 × DX」にずらす**。

## CodeScene の弱点（差別化の足場）

| 弱点                       | 内容                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------ |
| ブラックボックス           | Code Health の式・閾値非公開。学術検証は**Java のみ**。JS/TS の精度を裏付ける独立証拠なし              |
| LoC ベースラインと大差なし | ベンダー論文ですら「単純な LoC カウントが AUC 0.95、Code Health も 0.95」。25+ factor の付加価値に疑問 |
| 相関どまり                 | Code Red 論文は逆因果・交絡を著者自身が認める。controlled 実験なし                                     |
| モノレポ後付け             | リポジトリ単位設定。**パッケージ/workspace を一切モデル化しない**。フォルダの集まりとして扱う          |
| 型情報不使用               | TS 型システムを無視。「型リネームで churn が誇張される」弱点を自認                                     |
| DX 摩擦                    | ユーザー不満トップ3 = 学習曲線・CI 統合の手間・UX                                                      |
| 価格/ロックイン            | per-active-author €18-27/月。セルフホストは Enterprise のみ                                            |

## 商用競合（振る舞い分析の4機能で評価）

| ツール                           | Hotspot(churn×複雑度) | Temporal Coupling | Bus factor | Health トレンド | JS/TS      | OSS            |
| -------------------------------- | --------------------- | ----------------- | ---------- | --------------- | ---------- | -------------- |
| **CodeScene**                    | ✅                    | ✅                | ✅         | ✅              | Strong     | ❌ proprietary |
| Teamscale (CQSE)                 | △                     | ❌/不明           | △          | ✅              | Strong     | ❌             |
| SonarQube/Cloud                  | ❌                    | ❌                | ❌         | △(静的のみ)     | **Strong** | 🟡 Community   |
| Qlty (旧 Code Climate)           | ⚠️要確認              | ❌                | ❌         | ⚠️              | Strong     | 🟡 CLI         |
| Codacy / DeepSource / CodeFactor | ❌                    | ❌                | ❌         | △               | Strong     | ❌             |
| NDepend / CodeMR                 | ❌                    | ❌                | ❌         | △               | **NONE**   | ❌             |
| Sigrid (SIG)                     | ❌                    | ❌                | ❌         | △               | Medium     | ❌             |

**用語の罠**: 各社の "hotspot" は意味が違う。Sigrid/Embold の hotspot = 静的負債密度（git 由来でない）、SonarQube "Security Hotspots" = 別概念。SonarQube は git **blame** を new-code/作者帰属に使うが **churn/temporal-coupling/hotspot ランキングはしない**（CodeScene の領域）。

## OSS / 直接競合（最重要）

### 振る舞い分析の中核

| ツール                 | 言語/実装          | 機能                                                                                                             | TS native      | 状態                    | License                 |
| ---------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------- | ----------------------- |
| **code-maat**          | Clojure/JVM        | temporal coupling, churn, ownership, soc, age 等18種（**AST/複雑度なし、git-log のみ**）                         | 言語非依存     | 安定(2023)              | GPL-3.0                 |
| **code-complexity**    | TypeScript         | **churn × 複雑度 hotspot**（sloc/cyclomatic/halstead）。coupling/health なし                                     | ◎              | **stale(2022)**         | MIT                     |
| **@softarc/detective** | **TypeScript**     | **hotspot(変更×複雑度) + change coupling + team alignment**。Tornhill 本に着想                                   | ◎              | 維持(2024, ★165)        | MIT                     |
| **fallow**             | Rust/oxc           | churn×複雑度 hotspot, ownership/bus factor, health trend, 循環依存, 重複。**型情報なし・temporal coupling なし** | ecosystem(npm) | 非常に活発(★3.6k, 2026) | MIT(静的)/有償(runtime) |
| **repowise**           | Python/tree-sitter | hotspots, ownership%, **co-change pairs**, bus factor, module health, **MCP対応**。multi-repo                    | Full tier      | 活発(★2.3k, 2026)       | AGPL+商用               |

### 周辺

- **git-of-theseus**（Python）: code age / line survival。hotspot なし。
- **PyDriller**（Python）: MSR フレームワーク。自前実装の土台。
- **truckfactor / Bus Factor Explorer**（Python）: bus factor だが**リポジトリ/ディレクトリ粒度**、パッケージ非対応。
- **charlie-git / GitIntel-MCP-Server / lore-mcp**（Node/TS）: git 履歴 hotspot だが**複雑度がヒューリスティック（AST 非使用）or regex**。
- **churn_vs_complexity**（Ruby gem）: churn×complexity、JS/TS は ESLint 経由。

### 静的 TS ツール（git 履歴を一切使わない）

- **dependency-cruiser**（活発、MIT）: 依存グラフ + **アーキテクチャルールの CI 強制**。`cruise()` API。最も成熟。
- **skott**（活発、MIT）: 依存グラフ + 未使用検出。**モノレポ resolver が最良**。
- **madge**（停滞）: 循環依存。pnpm/alias で取りこぼし。
- **knip**（活発、ISC）: デッドコード検出。モノレポ/project references 対応最良。
- **ts-morph**（MIT）: AST 操作ライブラリ（製品でなく部品）。
- **syncpack / manypkg**: package.json の依存バージョン整合。

## モノレポツールは振る舞い分析を埋めない（確認済み）

- **Nx affected**: git を「base→head の現在 diff」にしか使わない。churn/hotspot/coupling/health を**一切計算しない**。"affected" = ビルド対象であってリスク対象でない。
- **Nx Cloud / Polygraph**: 解析は CI タスク（duration/cache/flaky）と**静的**な構造グラフ・conformance のみ。git 履歴リスク分析なし。
- **Turborepo**: package graph + task graph + cache のみ。コード分析なし。

→ **「TS-AST を読むが履歴を見ない静的勢」と「履歴を読むが AST/言語を見ない git 勢」に二分**され、両者を TS の本物の AST（型情報）とパッケージグラフで橋渡しするものが欠けている。

## 空白地帯（gap 仮説）

### gap-1: TS 型システムを使った依存・結合分析【最有力・最も模倣困難】

既存ツールは**すべて構文/tree-sitter/regex ベースで型情報を使わない**。ts-morph / Compiler API でしか実現できない領域。Rust(oxc)/Python(tree-sitter) 勢が原理的に踏み込めない。型レベルの実依存 × 共変更で「隠れた結合」を高精度化、型リネーム由来の偽 churn を除外。

### gap-2: パッケージグラフ × git 履歴 =「リスク版 affected」

Nx/Turborepo の affected は「ビルド対象」だけ。同じグラフに churn/coupling/health を載せ「この PR は hotspot パッケージに触れ、bus factor 1、3パッケージと隠れ結合」を PR 警告。Nx/Turborepo のグラフを**入力として再利用**。

### gap-3: 透明・再現可能・OSS な Code Health

式・閾値・重みを**全公開**しキャリブレーション可能に。OSS 再実装は**存在しない**。eslint-plugin-sonarjs の Cognitive Complexity / FTA 等を土台に。

### gap-4: DX・CI・エージェント統合のファーストクラス化

`npx` 一発・ゼロコンフィグ・JSON 出力・GitHub Actions テンプレート・**Agent Skill 同梱**。
fallow/repowise は MCP を持つが TS native でない。dowsing は MCP を持たない —— tool が CLI と 1:1 になり、
ホストごとの登録が要るのに対し、CLI + skill はシェルを持つあらゆるホストで動く
（2026-07-31 決定、[06-stack.md](./06-stack.md#エージェント統合--cli--agent-skillmcp-は不採用2026-07-31-決定)）。

### gap-5: モノレポ/workspace を第一級市民に

pnpm/Nx/Turborepo の設定を直接読み、パッケージ境界・内部依存・公開 API を理解した上で分析。**bus factor / code-health trend を「パッケージ単位」で**出す（既存は全てリポジトリ or ファイル粒度）。

## 差別化にあたっての警告

1. **git log + 複雑度だけの hotspot は差別化にならない**（fallow/repowise/code-complexity/@softarc/detective が既にやっている）。
2. **JS/TS の汎用 Code Health 精度で CodeScene と正面勝負しない**。
3. **repowise（AGPL/Python/tree-sitter/MCP/活発）と @softarc/detective（TS native/MIT）が最大の脅威**。差別化（**TS 型情報 × Nx/Turborepo native × パッケージ単位の振る舞い分析 × ライセンス**）を明確にしないと「劣化版」になる。実装前に両者をハンズオン検証すべき。
4. Code Health の ROI 金額換算・ACE 級 AI は proprietary で参入障壁が高い。初手はそこを狙わない。

## やるべき検証（実装前）

- [ ] **repowise** と **fallow** と **@softarc/detective** を実際の TS モノレポで動かし、出力品質・型情報の扱い・モノレポ精度を確認。
- [ ] dependency-cruiser の `cruise()` API でモノレポのパッケージグラフが期待通り取れるか PoC。

## Sources（主要）

- https://github.com/fallow-rs/fallow / https://github.com/repowise-dev/repowise
- https://github.com/angular-architects/detective / https://github.com/simonrenoult/code-complexity
- https://github.com/adamtornhill/code-maat
- https://nx.dev/ci/features/affected / https://turborepo.dev/docs/core-concepts/package-and-task-graph
- https://github.com/sverweij/dependency-cruiser / https://github.com/antoine-coulon/skott
- https://codescene.com/use-cases/sonarqube-vs-codescene / https://codescene.com/pricing
