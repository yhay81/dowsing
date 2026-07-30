---
name: yacs
description: リファクタリングやコード改善の優先順位を決めるとき、「どこから直すべきか」「このリポジトリの hotspot は」「技術的負債の一番効く場所は」と聞かれたときに使う。git の変更履歴 × 複雑度で hotspot（頻繁に触る × 複雑なファイル）を特定する。
---

# yacs — behavioral code analysis

「限られた時間で、どこを直せば一番効くのか？」に答えるツール。
静的解析の警告を全部直すのではなく、**頻繁に変更され、かつ複雑な**コード（hotspot）に投資する。

## 使い方

MCP サーバ（`yacs`）が接続されている場合は tool を使う:

1. **`yacs_findings`** — 複数の指標が重なった「まず見るべき場所」。**起点はここ**。
2. **`yacs_hotspots`** — hotspot 上位を取得。`top`（件数）と `package`（絞り込み）を指定可能。
   リファクタ対象の提案は必ずこのランキングを根拠にする。
3. **`yacs_hidden_coupling`** — 依存関係がないのに同時変更されるパッケージ対。
   **変更の影響範囲を尋ねられたときに必ず確認する**（依存グラフだけでは見えない）。
4. **`yacs_file_metrics`** — 特定ファイルの内訳（LoC / cyclomatic / cognitive / churn / スコア構成）。
   「なぜこのファイルが上位なのか」を説明するときに使う。
5. **`yacs_refresh`** — 大きな変更を加えた後に再解析させる。

MCP が未接続の場合は CLI を使う:

```bash
npx -y yacs hotspots --top 15
npx -y yacs coupling --hidden
npx -y yacs report          # 共有可能な単一 HTML
```

## 解釈のガイド

- `score = rank(変更頻度) × rank(複雑度)`。0–1 で、両方が高いものだけが上位に来る。
- **複雑でも score 0 のファイルは触られていない** — リファクタの ROI は低い。提案しない。
- **hidden coupling は「壊れやすさ」の警告**。`kind: "hidden"` は依存グラフに辺がないのに繰り返し
  同時変更されている＝片方だけ直すと壊れる可能性がある。あるパッケージを変更するとき、
  その相手も確認するようユーザーに促す。`degree` は 2·|A∩B| / (|A|+|B|)。
- 応答の `note.git.excluded` に除外済みコミット数（merge / bot / format-only）が入っている。
  ユーザーに結果を示すときは、この除外があることと、期間（`since`）を添えて正直に伝える。
- 判断の根拠（式・閾値）はリポジトリの docs/04-metrics.md にすべて公開されている。
