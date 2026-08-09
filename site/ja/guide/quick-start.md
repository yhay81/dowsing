---
description: "npx dowsing analyze から掘り下げまで"
---

# クイックスタート

## 必要なもの

- **Node.js 22 以上**
- **git 履歴のあるリポジトリ** ―― 変更頻度を計算するために使います
- TypeScript のコードベース（モノレポでも単一パッケージでも動きます）

::: warning shallow clone では動きません
`git clone --depth 1` や CI の既定設定で履歴が浅いと、変更頻度・hotspot・coupling がすべて壊れます。dowsing は起動時に検出して警告しますが、結果は信用できません。CI では `fetch-depth: 0` を指定してください。
:::

## まず動かす

インストールは不要です。

```bash
npx dowsing analyze
```

数秒で、次のような出力が得られます（2,238 ファイル / 3,920 コミットのモノレポで約 7 秒）。

```
  Discovering workspace... 40 packages (pnpm)
  Reading git history (last 1000 change units)... 3920 commits
    excluded: 6 merge, 0 bot, 1 format-only, 0 ignore-revs
  Parsing AST (oxc)... 2238 files
  Building package graph... 40 packages, 168 edges
  Computing change coupling... 500 file pairs, 25 package pairs (1 hidden)

⚠ Most-changed files (complexity=loc):
┌───┬─────────────────────────────┬─────────┬────────┬─────┬────────┬──────┬─────┬───────┬───────────┐
│ # │ file                        │ commits │ slices │ rec │ co-med │ deps │ loc │ score │ package   │
├───┼─────────────────────────────┼─────────┼────────┼─────┼────────┼──────┼─────┼───────┼───────────┤
│ 1 │ services/api/src/runtime.ts │     255 │  10/10 │   0 │      3 │   12 │ 857 │ 0.999 │ @acme/api │
└───┴─────────────────────────────┴─────────┴────────┴─────┴────────┴──────┴─────┴───────┴───────────┘
  ordered by change frequency; loc is a cost, not a multiplier — dowsing.yhay81.com/metrics/validation

📌 Top findings (where to look first):
  🔥 services/api/src/runtime.ts — Changed often and complex (255 commits, 857 LoC)
  🔗 @acme/admin-web ↔ @acme/customer-web — Changed together 91 times with no dependency between them (degree 33%)
```

この表は**素の変更頻度順**です ―― 後ろに続く列（`slices` = 慢性度、`rec` = 変更単位で数えた新しさ、`co-med` = 中央値のコミットで一緒に巻き込まれる他ファイル数、`deps` = import しているファイル数、`loc` = コストとしてのサイズ）は、それぞれ独立した観測値で、判断するのはあなたです。末尾の `score` は旧来の合成スコアで、継続性のためだけに残っています。[自前の反証ハーネスに負けており](../metrics/validation)、並び順ではありません。

結果は `.dowsing/dowsing.json` にも保存されます。

::: tip 除外件数が表示される理由
merge / bot / format-only コミットを除外したことを毎回明示します。silent に除外すると「全部見た結果」だと誤解されるためです。何を見て何を見なかったかが分からない数字は信用できません。
:::

## 気になったところを掘る

### なぜ一緒に変わるのか

隠れた結合が出たら、実体を確認します。

```bash
npx dowsing why @acme/admin-web @acme/customer-web
```

```
■ File pairs that change together most
  src/lib/server-api.ts        ↔  src/lib/server-api.ts          13
  src/app/(authed)/page.tsx    ↔  src/app/(authed)/page.tsx      15

■ Representative commits (newest first)
  c23db79c 2026-07-09 add re-login prompt on session expiry to both web apps [A:3 B:6 files]
```

同名のファイルが両方にあり、同じ変更が手作業でコピーされていることが分かります。共通パッケージへの抽出候補です。

### その変更頻度は本物か

```bash
npx dowsing analyze --verify-churn
```

AST を比較して、リネーム・整形だけの変更を実質的な編集から切り分けます。

```
🔍 Churn verification (AST comparison, top 20 files):
  513 of 568 revisions were structural changes (55 inflated: 12 rename-only / 35 formatting-only / 8 identical (moved, etc.))
  ⚠ customer-detail-panel.tsx: 42% of its churn changes no code structure
```

リビジョンごとに `git show` を実行するため、上位 N 件だけを対象にするオプトインです。

### このファイルを変えたら、何が露出するのか

変更の影響が大きそうなファイルを編集する前に、どの export が到達を運んでいるのかを確認します。

```bash
npx dowsing impact src/core/config.ts
```

```
src/core/config.ts (@acme/core)
  file blast radius: 12 direct dependents (9 type-only), 38 transitive
┌───────────────┬───────┬───────────┬───────────┬────────────────┐
│ export        │ kind  │ importers │ type-only │ re-exported by │
├───────────────┼───────┼───────────┼───────────┼────────────────┤
│ defineConfig  │ value │         9 │         6 │              1 │
│ DowsingConfig │ type  │         7 │         7 │              1 │
└───────────────┴───────┴───────────┴───────────┴────────────────┘
  no static importer found for: loadLegacyConfig (aliases, dynamic imports, `import x = require()`, and external consumers are invisible here)
```

型のみの importer はコンパイル時の露出で、ランタイムの爆風はありません。「no static importer found」は意図的に「unused」ではありません ―― 静的解決にはすべては見えず、実行結果には自分自身の盲点も表示されます。これはファイルを変更した**場合**の露出であって、変更するという予測ではありません。列の読み方は [結果の読み方](./reading-results) を参照してください。

### なぜ複雑なのか

```bash
npx dowsing health --file src/foo.ts
```

```
  health: 4.9 / 10  (lines-of-code baseline: 10.0)
  deductions from 10.0:
    -3.00 high cognitive complexity (50 > threshold 15, severity 1.00)
         → validateConfig (cognitive=50, L3)
    -2.13 complex function (27 > threshold 10, severity 0.85)
         → validateConfig (cyclomatic=27, L3)
```

LoC ベースラインが 10.0 なのに health が 4.9 ―― 短いけれど密なファイルです。行数だけを見る指標では見落とされます。

### 知識がどこに集中しているか

```bash
npx dowsing knowledge
```

パッケージ単位の bus factor と、主要開発者が抜けたときの影響が出ます。

## エージェントから使う

登録するものはありません。エージェントは CLI を叩けるので、インターフェースは 1 コマンドで伝わります。

```bash
npx dowsing --help
```

任意の Agent Skill を入れておくと、いつ使うべきか・数値をどう読むかをエージェントが知ることができます。

```bash
gh skill install yhay81/dowsing dowsing --agent claude-code --scope user
```

以降、エージェントは自分の作業を自分で確認できます ―― 変更の影響が大きいファイルを編集する前に `dowsing impact`、変更を完了と宣言する前に `dowsing diff`。そして「これと一緒に変わるのは普通どれ？」に、裏付けのコミット付きで答えられます。詳しくは [エージェント統合](./agents) を参照してください。

## 完了と言う前に確かめる

```bash
npx dowsing diff origin/main --co-change
```

返ってくるものは 2 つ。まず ―― `--co-change` でオプトインした場合 ―― 変更したファイルに歴史的な共変更相手がいて、それが未編集のままなら、dowsing は証拠コミット付きでそう言います。

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30
```

変更が必要とは限りません ―― この警告は履歴に裏打ちされた問いであって、指示ではありません。1 回の実行で最大 3 件、何もなければ沈黙し、ビルドは落としません。既定で off なのは、[事前登録した有用性研究が合格基準に届かなかった](/ja/metrics/validation)ためです（補正編集の率は対照の約 1.26 倍で、凍結していた 2 倍の基準に未達）。次に、変更されたすべてのファイルが両方のリビジョンで測り直されます。

```
📉 Measured complexity (base → head):
  cognitive -41 / cyclomatic -22 / LoC -111
```

誰が変更したかは問いません ―― あなたでも、エージェントでも、CI 上の PR でも。詳しくは [効果を実測する](./closing-the-loop) を参照してください。

## 次に読む

- [結果の読み方](./reading-results) ―― 数字をどう解釈し、何を無視すべきか
- [CLI リファレンス](../reference/cli) ―― 全コマンドとオプション
- [CI 連携](./ci) ―― 品質ゲートと PR コメント
