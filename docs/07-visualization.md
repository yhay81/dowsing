# 07. 可視化の設計

> CLI で動かし、結果をブラウザ/静的レポートで見せる。技術選定は [06-stack.md](./06-stack.md)。

## 方針

- **2モード提供**:
  1. **インタラクティブ**（`dowsing serve`）: ローカルサーバ＋ブラウザ。探索的に深掘りできる。
  2. **静的レポート**（`dowsing report`）: 単一 HTML / SVG / PNG。CI 成果物・PR 添付・共有用。
- **データと表示の分離**: 可視化はすべて `dowsing.json` を消費する。再解析不要。
- **パッケージグラフを主役に**: CodeScene の circle packing（フォルダ階層）は踏襲しつつ、**パッケージ依存グラフ上にリスクを載せる**ビューを dowsing の看板にする。
- **透明性 UI**: どのスコアもクリックで「内訳（churn × complexity の値、health を引いた smell 一覧）」を表示。

## ビュー一覧

### V1. Hotspot Map（circle packing / enclosure diagram）

- フォルダ→パッケージ→ファイルの入れ子の円。**面積 = 複雑度(LoC)、色 = 変更頻度 or Code Health**。CodeScene の看板ビューの相当物。
- 実装: **@visx/hierarchy**（d3-hierarchy の pack）。ズーム可能。
- クリックで該当ファイルの内訳パネル（複雑度・churn・health smell・所有者）。

### V2. Package Risk Graph ★ dowsing の看板（gap-2/gap-5）

- ノード = パッケージ、エッジ = パッケージ依存。
- **ノードの大きさ/色 = hotspot/health/bus factor**。**エッジ = 依存の太さ + 隠れた結合（依存辺がないのに高 coupling）を別色で重畳**。
- 「この PR が触るパッケージ」をハイライトする affected オーバーレイ。
- 実装: **React Flow + dagre/elkjs**（パッケージ数は通常数十〜数百なので十分）。大規模なら sigma.js。

### V3. Change Coupling Graph

- ノード = file/package、エッジ = 結合度（%）。SOC が高いノードを強調。
- **隠れた結合**（型グラフにない共変更）を赤エッジで強調 = 差別化。
- 実装: React Flow or cytoscape.js（グラフアルゴリズムが要るなら）。

### V4. Knowledge Map / Bus Factor

- circle packing を main developer で再着色（V1 と同レイアウト、色だけ替える）。
- **パッケージ単位の bus factor バッジ**（1 は赤）。off-boarding シミュレーション（開発者選択 → 孤立パッケージ赤）。
- minor-contributor ヒートマップ。

### V5. Trends（時系列）

- Code Health / 複雑度 / hotspot ランキングの推移。code age 分布。
- git 活動のカレンダーヒートマップ。
- 実装: **Recharts**（トレンド線、Brush ズーム）+ **nivo/calendar**（ヒートマップ）。長い履歴なら ECharts。

### V6. Findings（合成インサイト）

- 「hotspot かつ bus factor 1」「health 低下中かつ active」等の**actionable な発見**をカード/テーブルで一覧。優先順位付き。
- これが「どこから直すか」への直接の答え。CLI 出力とも共通。

## レイアウト（SPA）

```
┌────────────────────────────────────────────┐
│ dowsing  [Hotspot][Packages][Coupling][Know.][Trends][Findings] │
├──────────────────────────────┬─────────────┤
│                              │ 詳細パネル   │
│   メインビュー（選択中）       │ - スコア内訳 │
│   (circle packing / graph)   │ - smell一覧  │
│                              │ - 所有者     │
│                              │ - 結合先     │
└──────────────────────────────┴─────────────┘
```

## 静的レポート（`dowsing report`）

- **単一 HTML**: SPA を Vite でビルド → `window.__YACS__` にデータ埋め込み → `vite-plugin-singlefile` で1ファイル化。`file://` で開ける（fetch 不要なので全インライン）。
- **個別 SVG/PNG**: 依存グラフ = @hpcc-js/wasm-graphviz、チャート = Observable Plot/d3-node + resvg。CI で `docs/` や PR に添付。
- **Markdown サマリ**: findings 上位を Markdown で出力（PR コメント・README バッジ向け）。

## サーバ構成（`dowsing serve`）

```
React app → Vite ビルド → packages/web/dist を CLI に同梱(files:["dist"])
データ     → dowsing.json を /data.json で配信（大きい場合）or window 埋め込み（小）
サーバ     → sirv('dist', { single: true }) を node:http に載せ listen(0)
ブラウザ   → open('http://localhost:'+port)
```

- ライブ更新（watch して再解析）は将来。

## アクセシビリティ・実用性

- 色は colorblind-safe パレット（health の赤緑に依存しすぎない、形/数値も併記）。
- 大規模グラフは初期に「上位 N パッケージ」に絞り、展開で全体表示（silent truncation を避け、絞った旨を明示）。
- すべてのビューに「この指標は何か・式は何か」へのリンク（docs への導線）。透明性原則の徹底。
