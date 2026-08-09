---
description: "全コマンドとオプション"
---

# CLI コマンド

```bash
npx dowsing <command> [options]
```

## 共通オプション

ほとんどのコマンドで使えます。

| オプション            | 既定     | 説明                                                           |
| --------------------- | -------- | -------------------------------------------------------------- |
| `--window <n>`        | `1000`   | 解析窓（変更単位数）。リポジトリ固有の時計                     |
| `--since <date>`      | —        | カレンダー窓の開始。「リリース以降」など日付が主語の問いに使う |
| `--until <date>`      | —        | git 履歴の終了                                                 |
| `--complexity <type>` | `loc`    | 複雑度プロキシ: `loc` \| `cyclomatic` \| `cognitive`           |
| `--json`              | false    | JSON を標準出力へ                                              |
| `--config <path>`     | 自動検出 | 設定ファイル（`dowsing.config.ts` / `.mts` / `.mjs` / `.js`）  |
| `--refresh`           | false    | キャッシュを無視して測り直す                                   |
| `--no-cache`          | —        | キャッシュを読み書きしない                                     |

解析結果は `.dowsing/cache` に、HEAD・作業ツリーの状態・上記オプションをキーにしてキャッシュされます。キャッシュを使った場合は stderr にその旨を表示します。 `.dowsing/` は自分自身を ignore するので、`git status` を汚しません。

このページの要約は `dowsing --help` で得られます（前提・出力形式・終了コード・キャッシュも含みます）。

---

## analyze

ワークスペースを解析し、`.dowsing/dowsing.json` を生成して要約を表示します。

```bash
dowsing analyze [dir]
```

| オプション           | 既定                    | 説明                                              |
| -------------------- | ----------------------- | ------------------------------------------------- |
| `--top <n>`          | 10                      | 表示する hotspot 件数                             |
| `--out <path>`       | `.dowsing/dowsing.json` | 出力先                                            |
| `--verify-churn [n]` | 無効                    | 上位 N 件（既定 20）の変更頻度を AST 比較で検証   |
| `--min-degree <n>`   | 0.3                     | coupling の最小結合度（`30` のような % 表記も可） |
| `--min-shared <n>`   | 5                       | coupling の最小共有コミット数                     |

`--json` を付けると `dowsing.json` の内容を標準出力に出し、ファイルは書きません。

---

## hotspots

変更頻度の高い順にファイルを表示します。サイズはコスト列として並びます。旧来の合成 `score` は、継続性のための末尾カラムとしてだけ残っています ―― rank(freq)×rank(size) の式は[自前の反証ハーネスに負けており](/ja/metrics/validation)、並び順ではありません。

```bash
dowsing hotspots [dir] --top 15
```

---

## coupling

change coupling を表示します。

```bash
dowsing coupling [dir] --hidden
```

| オプション         | 既定  | 説明                                   |
| ------------------ | ----- | -------------------------------------- |
| `--hidden`         | false | 隠れた結合（依存関係のない共変更）のみ |
| `--files`          | false | ファイル粒度の coupling も表示         |
| `--top <n>`        | 20    | 表示件数                               |
| `--min-degree <n>` | 0.3   | 最小結合度                             |
| `--min-shared <n>` | 5     | 最小共有コミット数                     |

::: tip 閾値を下げて見落としを拾う
活発なパッケージ同士は分母が大きく degree が下がります。`--min-degree 15` で拾えることがあります。
:::

---

## why

2 つの対象が**なぜ**一緒に変わるのかを説明します。

```bash
dowsing why <a> <b>
```

対象はパッケージ名・ファイルパス・ディレクトリのいずれでも指定できます（パッケージ名 → 完全一致パス → 前方一致の順に解決）。

| オプション      | 既定 | 説明                     |
| --------------- | ---- | ------------------------ |
| `--cwd <path>`  | `.`  | 解析対象ディレクトリ     |
| `--top <n>`     | 10   | 表示するファイル件数     |
| `--commits <n>` | 10   | 表示する代表コミット件数 |

```bash
dowsing why @acme/admin-web @acme/customer-web
dowsing why packages/ui src/api --since "6 months ago"
```

---

## impact

ファイルのシンボルレベル爆風半径 ―― 編集する**前**に読んでください。

```bash
dowsing impact <paths...>
dowsing impact src/core/config.ts --json
```

| オプション     | 既定  | 説明                                    |
| -------------- | ----- | --------------------------------------- |
| `--cwd <path>` | `.`   | 解析対象ディレクトリ                    |
| `--top <n>`    | 20    | 表示する export 行数（JSON は常に全件） |
| `--json`       | false | JSON を標準出力へ                       |

ファイルの export ごとに表示します: その名前を import しているファイル数、そのうち何件が型のみ（コンパイル時の露出だけで、ランタイムの爆風なし）か、そしてどのバレルが先へ再 export しているか。`export {x} from` で再 export するファイルもその名前の importer として数えます ―― 2 つの列は重なるので、決して足し合わせないでください。名前空間 importer（`import * as ns`。`export * as ns from` も含む）は、どの export にも到達しうる包括的な参照として別枠で数えます。

静的な参照経路が見つからない export は「no static importer found」として並びます ―― 意図的に「unused（未使用）」とは呼びません: tsconfig の path alias、動的 import、`import x = require()`、リポジトリ外の消費者は静的解決には見えないためです。未解決 import の件数も表示し、そのギャップを可視化します。

これはファイルを変更した**場合**の露出です ―― 変更の仕方を決めるための観測であって、そのファイルが変更されるかどうかの予測ではありません。実行のたびに現在のソースを走査し直します（キャッシュは使いません）。git 履歴からの共変更コンテキストを加えるには、先に `dowsing analyze` を実行してください。

---

## health

Code Health と smell の内訳を表示します。

```bash
dowsing health [dir]
dowsing health --file src/foo.ts    # 1 ファイルの減点内訳
```

| オプション      | 既定 | 説明                         |
| --------------- | ---- | ---------------------------- |
| `--file <path>` | —    | 特定ファイルの内訳だけを表示 |
| `--top <n>`     | 10   | 表示件数                     |

---

## knowledge

ownership と bus factor を表示します。

```bash
dowsing knowledge [dir] --top 15
```

パッケージ単位の bus factor、貢献者一覧、主要開発者が抜けたときの影響（off-boarding シミュレーション）が出ます。

---

## report

自己完結の単一 HTML レポートを生成します。外部リクエストを一切行わず、データも埋め込み済みなのでそのまま共有できます。

```bash
dowsing report [dir] --out report.html
```

人に渡すためのファイルなので、埋め込み JSON も含めてメールアドレスはローカル部だけに
マスクされます。完全な解析結果は `.dowsing/dowsing.json` に残ります。

---

## init

`AGENTS.md` に dowsing のセクションを追記します。このリポジトリで作業するエージェントが、ホストを問わず dowsing の存在を知ることができます。

```bash
dowsing init
dowsing init --dry-run
```

| オプション      | 既定        | 説明                       |
| --------------- | ----------- | -------------------------- |
| `--cwd <path>`  | `.`         | 対象ディレクトリ           |
| `--file <path>` | `AGENTS.md` | 追記先                     |
| `--dry-run`     | false       | 書き込まずに内容を表示する |

再実行しても増えません（dowsing のセクションだけを更新します）。

---

## check

品質ゲート。違反があれば終了コード 1 を返します。

```bash
dowsing check [dir] --min-file-health 3
```

| オプション                  | 説明                                    |
| --------------------------- | --------------------------------------- |
| `--min-file-health <n>`     | ファイル health の下限                  |
| `--min-package-health <n>`  | パッケージ health の下限                |
| `--max-hotspot <n>`         | hotspot スコアの上限（0〜1）            |
| `--min-bus-factor <n>`      | パッケージ bus factor の下限            |
| `--max-hidden-coupling <n>` | 隠れた結合の件数上限                    |
| `--sarif <path>`            | SARIF を出力（GitHub Code Scanning 用） |

::: tip 既定では何も検査しません
閾値を明示指定したものだけを見ます。導入時はまず現状を測り、達成可能な値から始めてください。
:::

---

## diff

base からの変更を評価します: 共変更ツインの触り忘れ、触れた場所のリスク、そして 2 つのリビジョン間で複雑度が実際にどう動いたか。

```bash
dowsing diff <base>
dowsing diff origin/main --markdown
```

| オプション     | 既定   | 説明                                   |
| -------------- | ------ | -------------------------------------- |
| `--head <ref>` | `HEAD` | 比較先                                 |
| `--cwd <path>` | `.`    | 解析対象ディレクトリ                   |
| `--co-change`  | off    | 共変更ツインの触り忘れ警告をオプトイン |
| `--markdown`   | false  | PR コメント用の Markdown を標準出力へ  |
| `--out <path>` | —      | Markdown をファイルへ出力              |

**共変更ツインの触り忘れ（missedCoChanges、オプトイン）。** `--co-change` を付けると（または config に `diff.coChange` ブロックを書くと）、diff が編集したファイルの歴史的な共変更相手（既定で confidence ≥ 0.75、共有コミット ≥ 8）が未編集のままのとき、dowsing は最大 3 件の警告を出します ―― それぞれに、主張を 30 秒で自分の目で確認できる共有コミット数と証拠コミットのハッシュを添え、パッケージレベルの結合が hidden の場合は「no dependency edge」タグを付けます。advisory 専用です: 何も見つからなければ沈黙し、終了コードには影響せず、head で削除済みのファイルは提案しません。意図して分岐させるペアは `diff.ignoreCoChangePairs` に載せれば二度と出ません。

既定で off なのは、[事前登録した有用性研究が不合格になった](/ja/metrics/validation)ためです: 警告されたペアに相手側への補正編集が起きた率はマッチド対照の約 1.26 倍にとどまり、凍結していた 2 倍の基準に届かず、当初の閾値はノイズ予算も超えました（いまの既定 0.75 / 8 は、そのノイズ予算を満たす値です）。それでも各警告は、真であり検証可能な歴史的パターンであることに変わりありません ―― 証拠に裏打ちされた問いであって、編集漏れの証明では決してありません。**オプトインする前に [`dowsing backtest`](#backtest) を実行してください** ―― 研究のばらつきはリポジトリ間で大きく（0.68 倍〜3.45 倍）、意味を持つ比は、あなたの履歴の上での値だけです。

**複雑度の実測。** 変更された `.ts` / `.tsx` は両方のリビジョンから読み直して再パースするため、この差分は誰が変更したかに依存しません。詳しくは [効果を実測する](../guide/closing-the-loop) を参照してください。

---

## backtest

共変更警告の precision を**このリポジトリ自身の履歴**の上で測ります。オプトインの判断を、8 リポジトリの中央値ではなく、あなたのデータで行うためのコマンドです。

```bash
dowsing backtest
dowsing backtest --min-confidence 0.6 --min-shared 5 --json
```

| オプション             | 既定 | 説明                                 |
| ---------------------- | ---- | ------------------------------------ |
| `--replay <n>`         | 1000 | 履歴の末尾からリプレイする変更単位数 |
| `--follow-up <n>`      | 20   | 追跡窓（変更単位数）                 |
| `--min-confidence <n>` | 0.75 | 警告閾値の上書き                     |
| `--min-shared <n>`     | 8    | 警告閾値の上書き                     |

`diff --co-change` が使うものと同一の選定ロジックで履歴をリプレイします: 各変更単位で、当時表示されたはずの警告を発火させ、同じ作者が追跡窓の中で警告先の相手ファイルを編集したかどうかを、マッチドなコールド対照と比べて確かめます。判定はヒューリスティックです（研究のリポジトリ別基準: 比 ≥ 2 かつ precision ≥ 0.4、発火点 20 以上）―― あなた自身の履歴がこの基準を越えたときにだけ、オプトインを推奨します。公開済みの研究に対する簡略化（相手ファイルの生存チェックなし・対照マッチングの簡略化）はソースに明記してあり、いずれも警告に不利な方向へ効きます。

---

## 設定ファイル

上記の指定は `dowsing.config.ts` に固定できます。毎回渡さなくて済むようにするためのもので、**CLI フラグが設定ファイルより優先**され、設定ファイルが既定値より優先されます。

```ts
import { defineConfig } from "dowsing";

export default defineConfig({
  window: 1000,
  complexity: "cognitive",
  coupling: { minDegree: 0.3, minShared: 5 },
  health: { thresholds: { cognitive: 15 }, weights: { "large-file": 1.5 } },
  check: { minFileHealth: 4, maxHiddenCoupling: 0 },
  diff: {
    // このブロックを書くこと自体がツイン警告のオプトインになる（既定 off）
    coChange: { minConfidence: 0.75, minShared: 8, limit: 3 },
    // 意図して分岐させるペア ―― 二度と警告されない
    ignoreCoChangePairs: [["admin/src/api.ts", "customer/src/api.ts"]],
  },
});
```

探索順は `dowsing.config.ts` → `.mts` → `.mjs` → `.js`。`--config <path>` で明示もできます。TypeScript はそのまま読めるので（Node 22.18 以上の型ストリップ）、ビルド手順は要りません。

知らないキーは黙って無視せずエラーにします。設定したつもりの閾値が効いていない状態のほうが、起動時に落ちるより有害だからです。
