# 10. ロードマップ

> 「動くものを早く、差別化は段階的に」。各フェーズは**単体で価値が出る**ことを条件にする。
> 2026-07 改訂: エージェントファースト（skill を Phase 1 に前倒し）と効果の実測を反映。[00-vision.md](./00-vision.md) の「2026年の前提」参照。
> 2026-07-31 改訂: MCP サーバと `dowsing fix` を削除し、エージェント連携を CLI + skill に一本化した（後述「方針転換」）。

## 戦略の要約

1. **再現容易な土台（hotspot 等）を最速で出す**が、それは差別化でないと自覚する。
2. **エージェント連携を Phase 1 から出す** — 第一の消費者はエージェント。可視化 SPA は後回し。
3. 早期に**パッケージグラフ**と**型情報**という差別化軸を1つずつ載せる。
4. 土台が固まったら**効果の実測**（`dowsing diff` の複雑度差分）へ — 予測で終わらせない。
5. 各フェーズの最後に「CodeScene/repowise/fallow との差」を検証する。

## Phase 0: 足場（基盤整備）

**ゴール**: モノレポ雛形が動き、空の `dowsing analyze` が通る。

- pnpm workspace + Turborepo + tsdown + Vitest + changesets の構成（[06-stack.md](./06-stack.md)）。
  ※ この構成は Phase 6 で **Vite+** に統合した（後述「ツールチェーン統合」）。
- `packages/core` / `cli` のスケルトン（`mcp` / `agent` は 2026-07-31 に、`core` は
  2026-08-01 に削除して `cli` へ統合。`web` は後送り。[05-architecture.md](./05-architecture.md)）。
- `dowsing.json` の zod スキーマ。
- `examples/` にテスト用サンプルモノレポ。
- **競合 PoC**: repowise / fallow / @softarc/detective / code-complexity を実際の TS モノレポで動かし、出力・型情報の扱い・モノレポ精度を記録（[03-landscape.md](./03-landscape.md) の宿題）。
- **dependency-cruiser PoC**: `cruise()` でパッケージグラフが取れるか検証。
- **tsgo / `@typescript/api` PoC**: 型解析の主軸を ts-morph と tsgo（IPC 経由）のどちらに置くか、成熟度を判定（[06-stack.md](./06-stack.md)）。

**完了条件**: `dowsing analyze` がワークスペースを発見しパッケージ一覧を出す。

## Phase 1: MVP — Hotspot + エージェント統合（土台 × 第一の出力面）

**ゴール**: `npx dowsing` で hotspot ランキングが出て、**Claude Code から聞ける**。

- **git collector**: `git log --numstat -z` streaming パース。[09-pitfalls.md](./09-pitfalls.md) のチェックリスト（mailmap, bot除外, merge除外, リネーム検出, format除外, shallow警告）を**最初から**実装。
- **AST collector（高速パス）**: oxc で LoC/cyclomatic/cognitive/関数境界。
- **hotspot メトリクス**: churn × complexity、file→package 集約。
- **CLI**: `analyze` / `hotspots`、テーブル出力、`--json`。
- **MCP サーバ（`dowsing mcp`）**: 「hotspot 上位を返す」「このファイルのメトリクス内訳」を tool 化。旧 Phase 6 から前倒し。※ 2026-07-31 に削除（後述「方針転換」）。
- **Claude Code プラグイン / skill**: `/dowsing` で「次に直すべき場所」を聞けるようにする。
- **ゴールデンテスト**: 固定 git ログ＋固定 AST → 既知の hotspot 出力（[02-foundations.md](./02-foundations.md) の式に対する検証）。

**完了条件**: 実在の TS モノレポで hotspot 上位が妥当に出る。Claude Code のセッション内から dowsing にリスクをクエリできる。

**差別化チェック**: メトリクス自体は code-complexity と大差ない。エージェント統合の即時性で差をつけ、次フェーズで本丸へ。

## Phase 2: 差別化の核 — パッケージグラフ × 振る舞い ✅ 完了（2026-07-31）

**ゴール**: 「リスク版 affected」と change coupling。dowsing の看板。

- **package graph collector**: workspace 設定（pnpm/npm/yarn/Nx/Turborepo）+ **oxc の import 情報**でパッケージ依存グラフ（宣言依存と実 import 依存を区別）。dependency-cruiser は PoC の結果、不採用（[06-stack.md](./06-stack.md)）。
- **change coupling**: file/package 両粒度。Tornhill 方式（[04-metrics.md](./04-metrics.md)）。フィルタ実装。
- **隠れた結合**: 依存グラフに辺がないのに共変更するパッケージ対を `hidden` として分類（`type-only` / `declared-only` / `obvious` と区別）。
- **findings**: 複数指標が重なった「まず見るべき場所」を根拠付きで合成。
- **CLI**: `coupling`（`--hidden` / `--files`）、`report`（単一 HTML）。MCP に `dowse_hidden_coupling` / `dowse_findings` を追加。

**完了条件**: パッケージ依存グラフ上に hotspot/coupling が載り、CLI / HTML / MCP で参照できる。**これは Nx/Turborepo にも CodeScene にもない**。

**ドッグフーディング結果**（実プロジェクト A: 3,920 commits / 40 packages / 2,238 files, 解析 7 秒）: 隠れた結合を 8 件検出。3 つの Web アプリ（A / B / C）が相互に依存を持たないまま結合度 55–64% で共変更しており、構造に現れない結合の実例を確認。

## Phase 3: 偽 churn の除外 ✅ 完了（2026-07-31）

**ゴール**: 「変更頻度」の質を検証し、hotspot ランキングの精度を上げる。

> **当初計画からの変更**: 「ts-morph / `@typescript/api` による型依存グラフ」を主軸に据えていたが、
> PoC の結果（[06-stack.md](./06-stack.md)）を受けて**偽 churn の除外を主軸に切り替えた**。
> 理由: ① `@typescript/api` は npm 未公開、TypeScript 7 の `typescript` パッケージには JS API がない。
> ② ts-morph は動くが全パッケージ適用で解析時間が数倍になる。
> ③ **そして何より、偽 churn の除外に型情報は不要だった** — 構文 AST の正規化ハッシュ比較だけで
> リネーム・整形・ファイル移動を判別できる。型解析を待つ必要はなかった。

- **構造フィンガープリント**: AST を「識別子名を除いた構造」として正規化ハッシュ化
  （[ast/structure.ts](../packages/cli/src/core/ast/structure.ts)）。演算子・リテラル値は意味を持つので構造に含める。
- **churn 検証**: 各リビジョンの内容を AST 比較し、`changed` / `rename-only` / `format-only` /
  `identical`（移動）/ `unknown` に分類。**unknown は実変更として数える**（偽陰性を避ける安全側の設計）。
- **コスト制御**: `git show` の回数が膨大になるため hotspot 上位 N 件のみ（`--verify-churn`、既定 OFF）。
- **CLI**: `analyze --verify-churn` / `hotspots --verify-churn`。MCP に `dowse_verify_churn` を追加。

**完了条件**: 「変更頻度のうち何回が実質的な変更か」を根拠付きで示せる。**CodeScene が明示的に認める弱点**を直接埋める。

**ドッグフーディング結果**（実プロジェクト A, 上位 20 ファイル / 568 リビジョン, 解析 7 秒 → 12 秒）:
55 リビジョン（9.7%）が偽 churn（リネーム 12 / 整形のみ 35 / 内容不変 8）。
最悪のファイルは churn の 42% が意味を変えない変更だった。
実 diff で全件監査した結果、`format-only` 判定はすべてコメント・ドキュメント文の更新のみで、
コードは 1 行も変わっていないことを確認（誤判定なし）。

### バックログ入り: 型依存グラフ（シンボル単位）

「型グラフに現れない結合」の検出は、現状 import ベース（oxc）のパッケージグラフで実用的に機能しており
（Phase 2 でドッグフーディング済み）、シンボル単位まで降りる追加価値がコストに見合わない。
`@typescript/api` の公開、または**ファイル粒度**の隠れた結合が必要になった時点で再検討する。
なお oxc は `isType` フラグを返すため、**型のみの依存と値の依存の区別はすでにできている**。

## Phase 4: 閉ループ — 診断と修正の実行（`dowsing fix`）✅ 完了 → ❌ 撤回（2026-07-31）

> **この機能は同日中に削除した。** 実装は完走し、下記のとおり効果も実測できたが、
> 「dowsing を呼ぶのがエージェント」である以上、その内側で dowsing がさらに別のエージェントを
> 起動する構図が逆立ちしている。得られた価値のうち残す価値があったのは**効果の実測**だけで、
> それは `dowsing diff` に移した（後述「方針転換」）。以下は記録として残す。

**ゴール**: 計測 → LLM 診断 → エージェント修正 → 検証 → 改善幅の実測（[00-vision.md](./00-vision.md) 賭け 6）。

- **実行基盤**: **Claude Code CLI へのサブプロセス委任**を採用（PoC の結果、[06-stack.md](./06-stack.md)）。
  Agent SDK ではなく CLI にした理由は、ユーザーが既に認証済みで API キーの追加設定が要らないこと、
  そして**実行コストが取得できる**こと（ROI を主張するツールにとって必須）。
  Claude Code がない環境向けに `ANTHROPIC_API_KEY` フォールバックを持つ。
- **診断レイヤ**: hotspot 上位 N 件のみ。ファイル本文はプロンプトに埋め込まず**エージェント自身に読ませる**
  （プロンプトが肥大せず、大きいファイルも切り詰めなしで扱える）。決定的メトリクスと分離し「所見」と明示。
- **実行レイヤ**: 診断を添えて修正を委任 → **dowsing 側で** `tsc` / テストを実行して検証 → 効果を実測。
- **安全弁**: 未コミット変更があれば実行拒否 / 専用ブランチに隔離 / 検証失敗・diff 上限超過は破棄 /
  dry-run 既定 / 検証スクリプトが 1 つも無い場合は「合格」と報告しない。

**完了条件**: 「最 ROI の hotspot → 検証済みの修正 + 改善幅の数値」が 1 コマンドで出る。

**ドッグフーディング結果**（dowsing 自身の hotspot 1 位 `packages/cli/src/analyze.ts`, dry-run）:

```
cognitive -41 / cyclomatic -22 / LoC -111 | 型チェック ✓ テスト ✓ | $1.86
```

**「効いた」を予測ではなく実測で示せた**。別のファイル（既に単純な `churn.ts`）では
エージェントが「改善の余地なし」と判断して変更しなかった（$0.56）— 無理に変更しないのも正しい挙動。

**この実験から残したもの**: 前後の複雑度を測って差分で示す部分。`dowsing diff <base>` として
再実装し、base と head の両方を git から読み直して測る形にした。dowsing が起こした変更でなくても
測れるようになったため、CI で毎 PR 実行できる（実測の回数はむしろ増えた）。

## Phase 5: 社会的分析と透明な Code Health ✅ 完了（2026-07-31）

**ゴール**: knowledge / bus factor と、全公開・分解可能なヘルススコア。

- **ownership**: 追加行数ベースの main developer（blame の shallow ownership を避ける）、
  first authorship、minor contributors（< 5%）。mailmap 正規化と bot 除外が前提。
- **bus factor**: Avelino et al. の DOA + 貪欲法を**パッケージ粒度**で（[02-foundations.md](./02-foundations.md) §4.3）。
  既存ツールはリポジトリ全体かファイル単位しか出さないため、この粒度が差別化になる。
- **Code Health**: smell 4 種から開始。`health = 10 − Σ(weight × severity)`、LoC 重み集約。
  **どの smell が何点引いたかを完全表示**し、LoC ベースラインとの差分も併記。
- **CLI**: `knowledge` / `health`（`--file` で 1 ファイルの内訳）。HTML レポートと MCP tool にも統合。

**完了条件**: 「このパッケージは bus factor 1」が出る。各ファイルの health が「どの smell が何点引いたか」まで追える。

**ドッグフーディング結果**（実プロジェクト A）:

- **bus factor**: 40 パッケージすべてが 1（実質単独開発リポジトリなので計測として正しい）。
  off-boarding シミュレーションで「主要開発者が抜けると 40 パッケージが著者不在」と提示。
- **Code Health**: `env-guard.ts` は **LoC ベースライン 10.0 に対し health 4.9**。
  短いが複雑なファイルを正しく捉えており、**health が LoC の言い換えではない**ことを実データで確認。
  減点内訳は関数名と行番号まで特定できる（例: `validateConfig (cognitive=50, L3)` で −3.00）。

## Phase 6: 統合・配布

**ゴール**: エコシステムに乗る。

### CI 統合 ✅ 完了（2026-07-31）

- **`dowsing check`**: 品質ゲート。違反があれば非ゼロ終了。
  **既定では何も検査しない**（閾値を明示指定したものだけを見る）。
  導入直後に大量の違反で赤くなるとチームはゲートごと無効化してしまうため、
  「まず現状を測り、達成可能な閾値から少しずつ締める」運用を促す設計。
- **`dowsing diff <base>`**: PR がリスクの高い場所に触れているかを評価。
  `--markdown` で PR コメント用の出力。**変更の可否は判定しない** — 触れた場所のリスクと、
  「共変更の相手なのに触れられていないパッケージ」を提示して確認を促すだけに留める
  （相関を因果と偽らない、正直さの原則）。
- **SARIF 2.1.0**: GitHub Code Scanning 連携。**全 smell を出すとノイズになり
  「優先順位を付ける」という目的そのものを裏切る**ため、findings（複数指標が重なった箇所）と
  閾値超えのみを出力する。解析条件（期間・除外件数・shallow か）も properties に残す。
- **GitHub Actions テンプレート**（[templates/github-actions/](../templates/github-actions/)）:
  `fetch-depth: 0` の必要性と、閾値の決め方（現状を測ってから締める）をコメントで明記。

### ドキュメントサイト ✅ 完了（2026-07-31）

**VitePress 2**（Vite 8 系）。`docs/` が唯一の情報源で、ビルド時に取り込む。
一度 Astro Starlight に移したが、ツールチェーンを Vite+ に統合した結果、
Vite 8 に乗る VitePress 2 のほうが土俵が揃うため戻した（Vite+ 自身のドキュメントも VitePress）。

配信は **Cloudflare Workers の静的アセット**で、<https://dowsing.yhay81.com>。
Pages ではなく Workers を選んだのは、2026 時点で新規プロジェクトの推奨が Workers 側にあり、
`wrangler pages` が `wrangler deploy` への移行を案内する状態になっているため。
サーバ側のコードは持たず `assets` だけの Worker として置いている（[site/wrangler.jsonc](../site/wrangler.jsonc)）。
独自ドメインに移って正規 URL が定まったので sitemap も出すようにした。
GitHub Pages は停止済み（同じ内容が 2 か所に出て食い違うのを避ける）。

### ツールチェーン統合 ✅ 完了（2026-07-31）

Turborepo + tsdown + Vitest + oxlint の個別構成を **Vite+（`vp`）** に統合した。
パッケージマネージャは一度 bun に移したが、Vite+ の既定であり標準の経路から
外れない pnpm に戻している。詳細と理由は [06-stack.md](./06-stack.md#dowsing-自身のビルド構成)。

移行そのものが実バグを 3 件出した。いずれも「新しい観測手段を入れたから見えた」もの:

| 見つかった経緯                     | バグ                                                                               |
| ---------------------------------- | ---------------------------------------------------------------------------------- |
| bun へ移行したらテストが落ちた     | `discoverWorkspace` が bun ワークスペースを `npm-or-yarn` と誤判定（→ 検出を追加） |
| 型ありリント（tsgolint）の初回実行 | `analyzeSource` が AST の span をコードポイント単位で扱い、絵文字で LoC がずれる   |
| oxfmt 導入時に git がバイナリ判定  | ソース中の生の NUL バイトで `--numstat` が `-` を返し、3 ファイルの churn が欠落   |

加えて `verifyWorkspace` が実行系を `pnpm` 決め打ちしていたのも直した
（`packageManager` → ロックファイルの順に判定し、最後は npm に倒す）。

### 残作業

- npm 公開。パッケージ側の準備は完了（publint は 2 パッケージとも指摘なし、
  attw は ESM-only プロファイルで green。node10 と CJS require の失敗は
  ESM-only の意図した帰結）。リリース基盤（changesets の fixed 運用 +
  Trusted Publishing）も整備済みで、あとは npmjs.com 側で
  trusted publisher を設定するだけ。
- **可視化 SPA（needs 実証時のみ）**: バックログから昇格判断。

### 設定ファイル ✅ 完了（2026-08-01）

`dowsing.config.ts`（`.mts` / `.mjs` / `.js`）を実装した。docs に書いてあるのに未実装という
状態が Phase 6 まで残っていたもの。TS は Node の型ストリップでそのまま読むので、
トランスパイル手順は要らない（engines の下限を 22.18 にしてある理由の 1 つ）。

**知らないキーはエラーにする**。打ち間違えた閾値が黙って無視され「設定したつもりで
効いていない」状態になるほうが、起動時に落ちるより有害だと判断した。

なお `exclude` / `ignoreCommits`（除外パターンの上書き）は**入れていない**。
除外は現状ハードコードで（[09-pitfalls.md](./09-pitfalls.md) #2）、設定可能にするなら
`buildReport` 側の変更が要る。needs が出るまで持たない。

### パッケージ統合 ✅ 完了（2026-08-01）

`@dowsing/core` を `dowsing` に統合し、**公開パッケージを 1 つ**にした。分けていたのは
MCP サーバと agent パッケージが同じエンジンを共有していたためで、両方を削除した時点で
理由が消えていた。解析エンジンは `packages/cli/src/core/` の内部モジュールとして残す
（レイヤの境界は保つが、別パッケージとしては公開しない）。

連動採番（changesets の fixed）も不要になった。`@dowsing/core@0.1.0` は公開済みなので
deprecate する。

## 1.0 の条件 — `schemaVersion` を 1 に固定できること

閾値と重みは全て仮説として公開している（[04-metrics.md](./04-metrics.md)）。
実データで裏付けが取れるまで 0.x に留める。2026-07-31 に一次検証を実施した。

検証は 2 段階で実施した。一次（非公開の実プロジェクト A, 3,172 commits）と、
その制約を解消するための二次（公開 OSS 8 件, 計 202,604 commits）。

| 対象               | 結果 | 中身                                                                     |
| ------------------ | ---- | ------------------------------------------------------------------------ |
| Code Health の閾値 | ✅   | 8 件中 6 件で発火率 4〜13%。意図した水準。vue/core と nest は外れる      |
| health ≠ LoC       | ✅   | 最悪 top20 の重なりが 0%。ただし全体の順位相関は ρ=0.965（要注意）       |
| hotspot の予測力   | ✅   | 上位 20 件のリフトで LoC を上回る（平均 4.1x vs 3.0x, 6 リポジトリ）     |
| 複雑度を掛ける効果 | ❓   | churn 単独と同点（4.1x）。この評価軸では測れない — 別の検証が要る        |
| Many Arguments     | ✅   | 一次の「死んでいる」は誤り。OSS では 0.8〜6.4% 発火し他の smell と同水準 |

**hotspot は上位で LoC に勝つが、全体の順位では負ける**（AUC で 8 件中 7 件が LoC 優位）。
これは矛盾ではなく、LoC が「大きいが安定したファイル」を上位に積み上げるのに対し、
hotspot がそれを変更頻度で外すため。**評価は AUC ではなく precision@K で行う**という
方法論上の結論が、1.0 に向けた最大の収穫だった。

### 1.0 に残っているもの

両方とも 2026-07-31 に片付いた。

1. ~~複雑度を掛ける効果の検証~~ ✅ **正例の定義を変えたら差が出た**。
   「fix が 1 回以上」で測ると churn 単独と同点（4.1x）だが、
   **「test 期間に 3 回以上 fix された慢性ファイル」で測ると hotspot 14.4x に対し
   churn 12.2x**（5 リポジトリ中 4 件で hotspot 勝ち。負けは nx のみ）。
   複雑度は「欠陥が起きるか」ではなく「**一度で直しきれるか**」に効いている、
   という仮説と整合する。LLM を回さずに測れた。
2. ~~既定閾値の扱いの決定~~ ✅ **`--calibrate` を入れた**（オプトイン）。
   閾値をリポジトリ自身の分布（既定 p95）から決める。8 件での発火率のばらつきが
   **5〜37%（7.4 倍）から 6.8〜11.9%（1.75 倍）に収束**した。
   `config.healthThresholds` に校正後の値が入るだけで**形は変わらないので
   `schemaVersion` に影響しない**（懸念していた点は杞憂だった）。

**schemaVersion 1 を固定できる状態になった。** 1.0 を出すかはリリース判断。

なお校正は**絶対評価を相対評価に変える**（常に上位 5% 前後が出るので、
コードベース全体が均一に劣化している状態は見えなくなる）ため、既定にはしない。

## 優先順位の根拠

- Phase 1 で「エージェントから聞ける hotspot ツール」、Phase 2 で「**モノレポ native のリスク可視化**」。ここまでで既存 OSS を一歩抜く。
- Phase 3 で**入力データの質**を検証可能にした（偽 churn の除外）。当初は型情報を主軸に据えていたが、
  PoC の結果、より安く同じ目的（CodeScene の弱点を埋める）を達成できることが分かった。
- Phase 4（効果の実測）が**価値面の最大差別化**。Phase 1–3 の計測資産があって初めて「効果実測」が意味を持つため、この位置。
- Phase 5 は CodeScene の主要機能の透明版。parity を取りに行く。

## 実装から得た教訓（各フェーズのドッグフーディングより）

- **実データに当てるまでバグは見つからない**。Phase 1 では 22 万ファイル走査とスタックオーバーフロー、
  Phase 2 では degree の過大評価（単独変更コミットが分母から漏れる）が、どれも実リポジトリで初めて露見した。
- **ドリルダウン機能は検証装置でもある**。`dowsing why` は「なぜ結合しているか」を出すために作ったが、
  同じ数値を別経路で計算したことで coupling 本体のバグを暴いた。
- **判定を実 diff で監査する**。偽 churn の分類は全件を実際の diff と突き合わせて確認した。
  「動いた」と「正しい」は別。

## マイルストーンの検証軸（各フェーズ末）

- [ ] 実在の TS モノレポ（中規模）で破綻なく完走するか
- [ ] 出力が直感に合うか（既知の「やばいファイル」が上位に来るか）
- [ ] エージェント（Claude Code）から実用的に使えるか（レスポンス速度・出力の粒度）
- [ ] CodeScene / repowise / fallow と比べて何が優れ、何が劣るか
- [ ] 計算式が docs で完全に追えるか（透明性原則）

## 確定事項（2026-07-31）

- **名称: `dowsing`**。ダウジング（地下の水脈を探り当てる）から。
  当初の仮称 `yacs`（Yet Another Crime Scene）は npm で使用済みだったこともあり改称した。
  さらに 2026-08-01 に `dowse` から **`dowsing`** へ改称している。`dowse` は npm の
  類似名ブロック（`bowser` / `jose` / `vows` に似ていると判定）で publish できなかった。
  5 文字と短いほど無関係な既存パッケージと衝突するため、意味を保ったまま長い語に寄せた。
  ドメインも dowsing.yhay81.com へ移した。
  「表に見えないものを探り当てる」という、隠れた結合・偽 churn・知識の偏りを含む
  ツール全体の性格を表す。
- **ライセンス: MIT**。採用障壁を最小にする。競合 repowise の AGPL に対する差別化でもある。
- **ドッグフーディング先**: 3.9k コミット / 40 パッケージの実モノレポ。Phase 1 以降すべてのフェーズで使用。

## 方針転換: エージェント連携を CLI + skill に一本化（2026-07-31）

Phase 1 の MCP サーバと Phase 4 の `dowsing fix` / `dowsing diagnose` を削除した。
どちらも完走していたが、**dowsing の役割は「決定的な計測」だけであるべき**という結論に至った。

- **`dowsing fix` を削除**: 通常の利用線は「Claude Code → dowsing」であり、その内側で dowsing が
  サブプロセスとして別のエージェントを起動するのは呼び出し関係の逆立ち。外側のエージェントは
  会話の文脈もレビューのループも持っている。加えて `claude --output-format stream-json` の
  出力形状への依存は、差別化ゼロで保守コストだけが高い部分だった。
  残す価値があったのは**前後の複雑度の実測**だけで、これは `dowsing diff` に移した。
  移したことで「dowsing が起こした変更」に限らず測れるようになった。
- **`dowsing diagnose` を削除**: 「なぜ危険か」はエージェント自身がファイルを読めば分かる。
  所見と計測値を混ぜないための但し書きを毎回付けて回るコストのほうが高かった。
- **MCP サーバを削除**: tool が CLI サブコマンドと 1:1 だった。詳細は
  [06-stack.md](./06-stack.md#エージェント統合--cli--agent-skillmcp-は不採用2026-07-31-決定)。
- **代わりに入れたもの**: `dowsing --help` へのエージェント向け補足（前提・出力形式・
  終了コード・キャッシュ・数値の読み方）と、
  `.dowsing/cache` による解析結果のキャッシュ（MCP の in-process キャッシュに相当する利点を
  CLI に取り込む）。skill は数値の解釈に特化させた。
- **結果**: パッケージが 4 → 2、CLI から LLM 依存が消え、`ANTHROPIC_API_KEY` も
  Claude Code の存在も要らなくなった。dowsing は git 履歴と TS ソースだけを読む決定的なツールになった。
