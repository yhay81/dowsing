---
layout: home

hero:
  name: dowsing
  text: 履歴だけが知っていること
  tagline: TypeScript モノレポのための振る舞いベースコード分析。git 履歴を AST のレンズで読みます ―― import で繋がっていないのに一緒に変わるファイル、そのうち今回の変更で触れられていないもの、そして変更が複雑度を実際にどう動かしたか。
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
  - title: どのツールにも見えない結合を捉える
    details: コピーされた双子ファイル、暗黙のプロトコル、揃えて動かすべき設定 ―― どれも import の辺を持たないため、grep もモジュールグラフも nx affected もすべて見えません。dowsing diff --co-change は片側だけを変更したとき、過去のコミットを証拠として警告します ―― オプトインです。自前の事前登録研究がシグナルは弱いと示したためで、その数値も公開しています。
  - title: 編集する前に、シンボル単位の爆風半径
    details: dowsing impact はファイルの到達範囲を export 別に分解します ―― どの名前が何ファイルに import されているか、そのうち何件が型のみ（コンパイル時の露出だけ）か、どのバレルが先へ運ぶか。変更した場合の露出であって、変更するという予測ではありません。
  - title: モノレポとパッケージ境界が第一級
    details: pnpm / bun / npm / yarn workspaces と Turborepo / Nx / Vite+ を直接読み、パッケージグラフの上で分析します。依存関係がないのに毎回一緒に変わるパッケージを見つけられるのは、このためです。
  - title: 変更頻度が本物か検証する
    details: git の行 diff は意味の変化を判定できません。dowsing は各リビジョンの AST を比較して、実質的な編集をリネーム・整形・値バンプ・コメントだけの churn から切り分けます。
  - title: 自分の助言を検証し、負けたら公表する
    details: 当初の hotspot スコアは事前登録した反証ハーネスにかけられ、自身の入力である churn に勝てませんでした ―― そのため dowsing は合成スコアを売りません。すべての式と、すべての負の結果を公開しています。
  - title: コーディングエージェントのために作られている
    details: --help の 1 ページがインターフェースの全体で、全コマンドが JSON を話し、任意の Agent Skill が数値の読み方 ―― そして数値から主張してはいけないこと ―― を教えます。MCP サーバの登録は不要です。
---

## 30 秒で試す

```bash
npx dowsing diff origin/main --co-change
```

git 履歴のある TypeScript リポジトリで実行してください。設定は要りません。

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30

📉 Measured complexity (base → head):
  cognitive -41 / cyclomatic -18 / LoC -212
```

警告はどれも、裏付けのコミットを添えた反証可能な主張です ―― スコアではありません。1 回の実行で最大 3 件、何もなければ沈黙し、ビルドは落としません。意図して分岐させるペアは `dowsing.config.ts` に一度書けば二度と出ません。ツイン警告は自らの証拠によってオプトインです: [事前登録研究](/ja/metrics/validation)でシグナルは凍結済みの合格基準より弱いと分かったため、dowsing はこれを見落とし検出としてではなく、検証可能な歴史として提示します。

## 何が違うのか

このジャンルを切り拓いたのは [CodeScene](https://codescene.com/) です。dowsing はその核心的洞察 ―― **すべてのコードは等価ではない** ―― を踏襲しつつ、汎用ツールが構造的に弱い場所を狙っています。

|              | CodeScene                        | dowsing                                   |
| ------------ | -------------------------------- | ----------------------------------------- |
| モノレポ     | フォルダの集まりとして後付け対応 | **パッケージグラフが第一級**              |
| スコアの根拠 | 式・閾値が非公開                 | **全公開 ―― 負の結果も含めて**            |
| 変更頻度の質 | リネームで誇張されると自認       | **AST 比較で偽 churn を除外**             |
| シンボル到達 | モデル化していない               | **TS モジュールから export 別の爆風半径** |
| 触り忘れ     | モデル化していない               | **証拠コミット付きの共変更ツイン警告**    |
| 対象言語     | 39 言語                          | TS/TSX のみ（これが強みの源泉）           |
| 価格         | 有料（per-active-author）        | MIT                                       |

多言語のコードベースなら CodeScene のほうが適しています。dowsing は幅を捨てて、TypeScript モノレポでの精度を取っています。
