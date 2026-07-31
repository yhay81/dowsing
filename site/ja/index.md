---
layout: home

hero:
  name: dowsing
  text: どこを直せば一番効くのか
  tagline: TypeScript モノレポのための振る舞いベースコード分析。git 履歴とコード構造を掛け合わせ、投資対効果の高い場所だけを指し示します。
  actions:
    - theme: brand
      text: はじめる
      link: /ja/guide/quick-start
    - theme: alt
      text: dowsing とは
      link: /ja/guide/what-is-dowsing
    - theme: alt
      text: GitHub
      link: https://github.com/yhay81/dowsing

features:
  - title: 全部は直せない、を前提にする
    details: 静的解析は何千件もの警告を等価に並べます。dowsing は「頻繁に変更される × 複雑」なコードだけを hotspot として抽出し、優先順位を付けます。複雑でも誰も触らないコードは提案しません。
  - title: モノレポとパッケージ境界が第一級
    details: pnpm / bun / npm / yarn workspaces と Turborepo / Nx / Vite+ を直接読み、パッケージグラフの上で分析します。依存関係がないのに毎回一緒に変わるパッケージ ―― 構造に現れない結合を検出します。
  - title: 式をすべて公開している
    details: Code Health のスコアは「どの smell が何点引いたか」まで分解表示され、手で再計算できます。閾値も重みも仮説であることを明示し、リポジトリごとに校正できます。
  - title: 変更頻度が本物か検証する
    details: git の行 diff は意味の変化を判定できません。AST を比較して、リネーム・整形・コメント修正だけの「偽の変更頻度」を見分けます。
  - title: エージェントが第一の消費者
    details: --help の 1 ページがインターフェースの全体で、全コマンドが JSON を返します。任意の Agent Skill が「数値の読み方」を教えます。MCP サーバの登録は不要です。
  - title: 効いたことを実測する
    details: dowsing diff が前後のリビジョンを測り直し、複雑度が実際にどれだけ動いたかを返します。人間のコミットでも、エージェントのリファクタでも、CI 上の PR でも同じです。予測ではなく実測です。
---

## 30 秒で試す

```bash
npx dowsing analyze
```

git 履歴のある TypeScript モノレポで実行すると、hotspot ランキング・パッケージリスク・隠れた結合が出ます。設定は要りません。

```
⚠ Top hotspots (complexity=loc):
┌───┬────────────────────────────────┬───────┬────────┬────────┬─────────┐
│ # │ file                           │ score │   freq │     cx │ commits │
├───┼────────────────────────────────┼───────┼────────┼────────┼─────────┤
│ 1 │ services/api/src/runtime.ts    │ 0.999 │ 100pct │ 100pct │     255 │
│ 2 │ services/api/tests/db/…test.ts │ 0.997 │ 100pct │ 100pct │     128 │
└───┴────────────────────────────────┴───────┴────────┴────────┴─────────┘

🔗 Hidden coupling — 依存関係がないのに同時に変更されるパッケージ (1):
│ @acme/admin-web │ @acme/customer-web │ 33% │ 91 │ hidden ⚠ │
```

## 何が違うのか

このジャンルを切り拓いたのは [CodeScene](https://codescene.com/) です。dowsing はその核心的洞察 ―― **すべてのコードは等価ではない** ―― を踏襲しつつ、CodeScene が構造的に弱い領域を狙っています。

|              | CodeScene                        | dowsing                         |
| ------------ | -------------------------------- | ------------------------------- |
| モノレポ     | フォルダの集まりとして後付け対応 | **パッケージグラフが第一級**    |
| スコアの根拠 | 式・閾値が非公開                 | **全公開・手で再計算できる**    |
| 変更頻度の質 | 型リネームで誇張されると自認     | **AST 比較で偽 churn を除外**   |
| bus factor   | リポジトリ / ファイル単位        | **パッケージ単位**              |
| 修正         | 提案まで                         | **直して検証し、改善幅を実測**  |
| 対象言語     | 39 言語                          | TS/TSX のみ（これが強みの源泉） |
| 価格         | 有料（per-active-author）        | MIT                             |

多言語対応が必要なら CodeScene のほうが適しています。dowsing は TypeScript モノレポに全振りすることで精度を取っています。
