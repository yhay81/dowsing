---
description: "品質ゲート・PR コメント・Code Scanning"
---

# CI 連携

## 大前提: `fetch-depth: 0`

::: danger これを忘れると全部壊れます
dowsing は git 履歴から変更頻度を計算します。CI の既定は shallow clone なので、明示的に全履歴を取得してください。dowsing は浅い履歴を検出すると警告しますが、出力される数字は信用できません。
:::

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
```

dowsing が読むのは git 履歴と TypeScript のソースだけです。対象リポジトリの `node_modules` は**要らない**ので、インストールのステップは丸ごと省けます。

## 品質ゲート

```bash
dowsing check --min-file-health 3
```

違反があれば終了コード 1 を返します。

### 既定では何も検査しません

閾値を明示的に指定したものだけが検査対象です。

```bash
dowsing check          # → 何も検査しない、常に成功
```

これは意図的な設計です。**導入初日にリポジトリが真っ赤になるゲートは、修正されずにゲートごと無効化されます。** まず現状を測り、いま通る水準から始めて、改善に合わせて少しずつ締めてください。

### 使える閾値

| オプション                  | 意味                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--min-file-health <n>`     | ファイル health の下限                                                                                |
| `--min-package-health <n>`  | パッケージ health の下限                                                                              |
| `--max-hotspot <n>`         | 旧来の合成 hotspot スコア（0〜1）の上限 ―― [降格済みの指標](/ja/metrics/validation)。継続性のため残置 |
| `--min-bus-factor <n>`      | パッケージ bus factor の下限                                                                          |
| `--max-hidden-coupling <n>` | 隠れた結合の件数上限                                                                                  |

違反があると、原因まで表示されます。

```
✗ 1 violation (1 rule checked)
┌─────────────────┬──────────────────────────┬────────┬───────────┐
│ rule            │ target                   │ actual │ threshold │
├─────────────────┼──────────────────────────┼────────┼───────────┤
│ min-file-health │ src/ast/metrics.ts       │    4.5 │         5 │
└─────────────────┴──────────────────────────┴────────┴───────────┘
```

## PR のリスク評価

```bash
dowsing diff origin/main --co-change --markdown
```

その PR が**何に触れないままだったか、そしてどんなリスクのある地面を踏んだか**を Markdown で出力します。`--co-change` でオプトインすると、共変更ツインの警告が先頭に来ます ―― PR が編集したファイルの歴史的な共変更相手が未編集のままなら、各警告に共有コミット数と、主張を確認可能にする証拠コミットが添えられます。

```markdown
## dowsing — risk assessment

`origin/main...HEAD`: 21 files changed, 16 analysed across 4 packages

### 🔗 Files that usually change together with these — untouched in this PR

History, not judgement: each row is a falsifiable claim with the commits
that back it. If a pair is intentionally diverging, add it to
`diff.ignoreCoChangePairs` in `dowsing.config.ts` and it will never be
flagged again.

- This PR edits `admin-web/src/lib/server-api.ts` but not
  `customer-web/src/lib/server-api.ts` — in **41 of 45** recent meaningful
  changes to `admin-web/src/lib/server-api.ts`, both changed in the same
  commit (91%). The two packages have **no dependency edge** — nothing but
  history connects them.
  Last times: `3f21ab90` (2026-05-02), `b7c44e12` (2026-04-19),
  `91d0f3aa` (2026-03-30). It may not need changing — worth a look.

> **It touches 7 hotspots.** These change often and are complex — review them closely.

| file                             | hotspot | health | commits | lines |
| -------------------------------- | ------: | -----: | ------: | ----: |
| `packages/core/src/report.ts` 🔥 |    0.96 |   10.0 |       6 |    76 |

### 🔗 Packages that usually change alongside these, but were not touched

| changed         | not touched            | degree | co-changes |
| --------------- | ---------------------- | -----: | ---------: |
| @acme/admin-web | **@acme/customer-web** |    33% |         91 |
```

ツイン警告は advisory 専用です: 1 回の実行で最大 3 件、何もなければ出ず、終了コードには決して影響しません ―― `diff` はコメント、ゲートは `check` です。既定で off なのは、[事前登録した有用性研究が合格基準に届かなかった](/ja/metrics/validation)ためです（補正編集の率は対照の約 1.26 倍）。

::: tip 変更の可否は判定しません
dowsing はリンタではありません。「この変更は間違っている」とは言いません。あなたが踏んだ地面について履歴が知っていることを提示し、確認を促すだけです。いつもの共変更相手が未編集のままでも「変更が必要とは限りません」と添えます ―― 共変更の警告は歴史的事実であって、検出されたミスではありません。
:::

## GitHub Code Scanning (SARIF)

```bash
dowsing check --sarif dowsing.sarif
```

```yaml
- uses: github/codeql-action/upload-sarif@v4
  with:
    sarif_file: dowsing.sarif
    category: dowsing
```

### 全部は出しません

SARIF に出力するのは **findings（複数指標が重なった箇所）と閾値超えのみ**です。

全 smell を警告として並べると数千件になり、それこそが dowsing の避けたいノイズです。複数の指標が重なる少数の箇所だけを、証拠を添えて提示し、残りは沈黙します。dowsing は静的解析リンタの代わりではありません。

解析条件（期間・除外件数・shallow かどうか）も `properties` に残るので、後から「何を見た結果か」を追えます。

## テンプレート

[templates/github-actions/](https://github.com/yhay81/dowsing/tree/main/templates/github-actions) に 2 つ用意しています。

| ファイル            | 用途                       |
| ------------------- | -------------------------- |
| `dowsing-pr.yml`    | PR にリスク評価をコメント  |
| `dowsing-check.yml` | 品質ゲート + Code Scanning |

そのままコピーして使えます。閾値の決め方もコメントに書いてあります。

## モノレポでの実行時間

参考値（3,920 コミット / 40 パッケージ / 2,238 ファイル）:

| コマンド                 | 時間     |
| ------------------------ | -------- |
| `analyze`                | 約 7 秒  |
| `analyze --verify-churn` | 約 12 秒 |
| `diff`                   | 約 8 秒  |

CI に入れても支障のない範囲です。
