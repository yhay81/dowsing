# 08. CLI 設計

> CLI ファースト。インストールから最初の洞察まで1コマンド。技術は commander v15（[06-stack.md](./06-stack.md)）。

## 設計原則

- **ゼロコンフィグで動く**: `npx dowsing` だけでカレントのモノレポを解析し、要約を出す。
- **設定で深まる**: `dowsing.config.ts` で期間・閾値・重み・品質ゲートを上書き。
- **合成可能**: `--json` で機械可読出力。Unix 哲学（パイプ可能）。
- **正直な出力**: 除外したコミット数・サンプリングした旨・閾値が仮説である旨を表示。

## コマンド体系

```
dowsing <command> [options]

  analyze     モノレポを解析し dowsing.json を生成、要約を表示（デフォルト）  ✅実装済
  hotspots    hotspot ランキングだけを素早く表示                          ✅実装済
  coupling    change coupling / 隠れた結合を表示                          ✅実装済
  why <a> <b> 2 つの対象が「なぜ」一緒に変わるのかを説明                   ✅実装済
  knowledge   ownership / bus factor / knowledge map を表示               ✅実装済
  health      Code Health（透明版）と smell 内訳を表示                    ✅実装済
  report      解析 → 静的レポート（単一 HTML）を生成                      ✅実装済
  check       品質ゲート（閾値違反で非ゼロ終了）+ SARIF                   ✅実装済
  diff <base> 触れた場所のリスク + 複雑度の前後差分（実測）                ✅実装済
  serve       解析 → ローカルサーバ起動 → ブラウザで可視化                ※バックログ
```

## `dowsing why` — 結合のドリルダウン

`coupling` が「どこが結合しているか」を出すのに対し、`why` は**なぜ**を出す。
degree の数値だけでは行動に移せないため、実際に共変更しているファイルの組・
関与ファイル・代表コミットを提示して、結合の実体を確認できるようにする。

```console
$ dowsing why @acme/admin-web @acme/customer-web
@acme/admin-web ↔ @acme/customer-web
結合度 33% — 91 回同時に変更（それぞれ 228 / 328 リビジョン）

■ 最も一緒に変わるファイルの組
  src/lib/server-api.ts  ↔  src/lib/server-api.ts      13
  src/app/(authed)/page.tsx ↔ src/app/(authed)/page.tsx 15
  ...
■ 代表コミット（新しい順）
  c23db79c 2026-07-09 セッション失効時の再ログイン誘導を両方の Web アプリへ追加 [A:3 B:6 files]
```

対象はパッケージ名・ファイルパス・ディレクトリのいずれでも指定できる
（パッケージ名 → 完全一致パス → 前方一致の順に解決）。

## 主要オプション（共通）

```
--cwd <path>          解析対象のルート（既定: カレント）
--since <date|ref>    git 履歴の開始（既定: 12 months ago）
--until <date|ref>    git 履歴の終了
--package <glob>      対象パッケージを絞る（モノレポ）
--complexity <type>   loc|cyclomatic|cognitive（既定: loc）
--json                JSON を stdout に出力
--out <path>          dowsing.json の出力先（既定: .dowsing/dowsing.json）
--config <path>       設定ファイル（省略時は dowsing.config.ts などを探す）
--no-color            色を無効化
--top <n>             ランキングの表示件数
--refresh             キャッシュを無視して測り直す
--no-cache            キャッシュを使わない
```

## 体験フロー（想定）

```console
$ npx dowsing
dowsing v0.1.0 — behavioral code analysis for TS monorepos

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

  Next: `dowsing serve` to explore, `dowsing report` for a shareable HTML.
  All formulas: see docs/04-metrics.md
```

## 設定ファイル（`dowsing.config.ts`）

**CLI フラグ > 設定ファイル > 既定値**の順で効く。明示指定が常に勝つので、
設定ファイルがあることで CLI の意味が変わらない。

エージェントが叩く前提だと、この優先順位より**ファイルに固定できること自体**が重要になる。
毎回フラグで閾値を渡す運用は必ずブレて、渡し忘れた閾値は黙って既定値に戻り、
「先週と違う答え」が理由なく出てくる。

```ts
import { defineConfig } from "dowsing";

export default defineConfig({
  since: "12 months ago",
  complexity: "cognitive",
  coupling: {
    // すべて公開・上書き可（docs/04-metrics.md）
    minDegree: 0.3,
    minShared: 5,
  },
  verifyChurn: 20,
  health: {
    thresholds: { cyclomatic: 10, cognitive: 15, fileLoc: 400, arguments: 4 },
    weights: { "high-cognitive-complexity": 3.0, "complex-method": 2.5 },
  },
  check: {
    // dowsing check の品質ゲート。指定したものだけが検査される
    minFileHealth: 4,
    minPackageHealth: 8.5,
    maxHiddenCoupling: 0,
  },
});
```

- 探索順は `dowsing.config.ts` → `.mts` → `.mjs` → `.js`。`--config <path>` で明示もできる。
- **TS はそのまま読める**（Node 22.18+ / 24+ の型ストリップ）。トランスパイル手順は要らない。
- **知らないキーは弾く**。打ち間違えた閾値が黙って無視され、設定したつもりで効いていない
  状態が一番危ないため、読めない・形が違う設定は既定値に落とさずエラーにする。

## キャッシュ

解析結果は `.dowsing/cache` に残す。キーは **HEAD + 作業ツリーの状態 + 解析オプション**で、
同じキーなら再解析しない（`buildReport` は決定的なので結果は必ず一致する）。

- エージェントは 1 セッションで `hotspots` → `coupling` → `why` と続けて叩く。
  2 回目以降が即答になるかどうかが体験を決める。
- **キャッシュを使ったことは stderr に必ず表示する**。黙って古い数字を出さない（正直さの原則）。
- `--refresh` で測り直し、`--no-cache` で完全に無効化。
- git が使えない場所ではキャッシュしない（キーを作れないため）。

## 終了コードと CI 連携

- `dowsing check` は指定した閾値に違反があれば非ゼロ終了（quality gate）。既定では何も検査しない。
- `--sarif <path>` で GitHub Code Scanning へ。
- `dowsing diff <base>` で PR が触れた場所のリスクと、**複雑度の前後差分**を出す。
  変更の可否は判定しない。

## エージェント連携（`--help`）

- `dowsing --help` がインターフェースの正本。commander が出すコマンド・オプションの後段に、
  前提（git 履歴・shallow）・出力形式・終了コード・キャッシュ・数値の読み方を足している。
  `--agent-help` のような専用フラグは作らない（慣習ではなく、エージェントの反射は `--help`）。
- 数値の解釈は [Agent Skill](../skills/dowsing/SKILL.md) 側に置く。
- **MCP サーバは持たない**（2026-07-31 に削除。理由は [06-stack.md](./06-stack.md#エージェント統合--cli--agent-skillmcp-は不採用2026-07-31-決定)）。

## ヘルプ・発見性

- `dowsing --help` は要約。各サブコマンドに例を必ず付ける。
- 初回実行時に「解析には git 履歴が必要」「shallow clone だと精度低下」を警告。
- すべての指標表示に docs リンクを併記（透明性）。
