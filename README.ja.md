# dowsing

> [!NOTE]
> **ステータス: 終了 — このリポジトリはアーカイブされています(2026-08)。**
> dowsing は「どこを直せば一番効くのか?」に答えようとして、より稀なことを成し遂げました: 自らの主張を 3 つの事前登録研究にかけ — 合成 hotspot スコアは[反証ハーネスで不合格](./docs/11-validation-methodology.md)、共変更ツイン警告は[有用性研究で不合格](./docs/12-rethink.md)、エージェント in-the-loop パイロットは[天井(この規模では効果測定不能)](./benchmarks/agent-loop/) — すべての負の結果を公表し、各判定の帰結を製品に反映しました。ツール自体は以下のドキュメントどおり動作しますが、今後のメンテナンスは予定していません。
> 生き残るもの: AST 構造フィンガープリントエンジンは **[noopcheck](https://github.com/yhay81/noopcheck)** の中で生き続け、[docs/](./docs/) と [benchmarks/](./benchmarks/) の検証記録はこの分野で何かを作る人への参照として残ります。ドキュメントサイトは停止しました。内容はすべて本リポジトリの [site/](./site/) にあります。

> **Behavioral code analysis for TypeScript monorepos** — git 履歴を AST のレンズで読み、**履歴だけが知っていること**を教えるツール。import で繋がっていないのに一緒に変わるファイル、そのうち今回の変更で触れられていないもの、そして変更が複雑度を実際にどう動かしたか。

名前はダウジング（地下の水脈を探り当てる）から。隠れた結合・偽の変更頻度・知識の偏りといった、**表からは見えないものを探り当てる**ツールです。

## これは何か

本当に痛い結合は、どのツールにも見えない結合です。コピーされた双子ファイル、暗黙のプロトコル、揃えて動かすべき設定 — import の辺がないので、grep にもモジュールグラフにも `nx affected` にも映らない。**git 履歴には映っています。**

```
🔗 Files that usually change together with these — untouched here:
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    (together in 41/45 recent changes, 91%, no dependency edge)
    e.g. 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30
```

警告はスコアではなく、**証拠コミット付きの反証可能な主張**として出します。1 回の実行で最大 3 件、
何もなければ沈黙し、ビルドは落としません。意図して分岐させるペアは `dowsing.config.ts` に
一度書けば二度と出ません。そしてこの警告は**自らの検証結果によりオプトイン**（`--co-change`）です —
事前登録した有用性研究では、警告されたペアに補正編集が起きる率は対照の約 1.26 倍にとどまり、
凍結していた合格条件（2 倍かつ 40% 以上）に届きませんでした（[数値は公開しています](https://dowsing.yhay81.com/ja/metrics/validation)）。
dowsing はこれを「検証可能な歴史」として提示し、「見落としを防ぐ」という効果は主張しません。

- 🔗 **共変更ツインの未編集警告**（`dowsing diff --co-change` — 歴史的にほぼ常に一緒に変わってきたのに今回は未編集のファイルを証拠付きで提示。既定 off、上記の研究結果による）
- 📦 **モノレポ / パッケージグラフを第一級**に扱う（依存辺のない共変更 = hidden coupling の分類）
- 🧬 **変更頻度の検証**（AST 比較でリネーム・整形・値バンプを実変更から分離）
- 📉 **効いたかどうかを実測する**（リファクタ前後の複雑度を測り直して差分で示す）
- 🔍 **計算式と検証結果を全公開**（自前の反証ハーネスに負けた式は降格させ、その数値も公開）
- 🤖 **エージェントが第一の消費者**（CLI + Agent Skill。MCP サーバは持たない）
- ⚡ **`npx` 一発・ゼロコンフィグ**で DX を最優先

## 使い方

```bash
npx dowsing diff origin/main     # リスク + 複雑度の前後差分（--co-change でツイン警告をオプトイン）
npx dowsing coupling --hidden    # 依存関係がないのに一緒に変わるパッケージ
npx dowsing why <a> <b>          # なぜ一緒に変わるのか（ファイル単位で）
npx dowsing impact <file>        # export 別の爆風半径（どのシンボルが到達を運ぶか）
npx dowsing analyze              # 変更頻度・パッケージリスク・隠れた結合の全体像
npx dowsing health               # Code Health と減点の完全な内訳
npx dowsing knowledge            # bus factor（パッケージ単位）と off-boarding 影響
npx dowsing analyze --verify-churn  # 変更頻度のうち何回が実質的な変更か
npx dowsing backtest             # co-change 警告が「このリポジトリで」効くかを測ってから判断
```

解析結果は `.dowsing/cache` に残り、HEAD・作業ツリー・オプションが同じなら
2 回目以降は再解析しません（`--refresh` で強制的に測り直し）。

📖 **[dowsing.yhay81.com/ja/](https://dowsing.yhay81.com/ja/)** — 使い方・メトリクスの式・各数値の出典
（[English](./README.md) / [简体中文](https://dowsing.yhay81.com/zh/)）

`docs/` はこのツールをどう設計したかの記録です。使い方ではなく、
なぜこうなっているかを知りたい場合に読んでください。

- [docs/00-vision.md](./docs/00-vision.md) — ビジョンと差別化
- [docs/10-roadmap.md](./docs/10-roadmap.md) — 段階的な計画と各フェーズの実測結果
- [docs/README.md](./docs/README.md) — ドキュメント索引

## ターゲット

TS/TSX のモノレポ（pnpm / bun / npm / yarn workspaces, Nx, Turborepo, Vite+）。単一パッケージでも動く。CLI ファースト、可視化はブラウザ or 静的 HTML。

対象リポジトリの `node_modules` は要りません。git 履歴と TypeScript のソースだけを読みます。

## エージェントから使う

dowsing はコードを直しません。**どこを直すべきかを示し、直した後に効いたかを測る**のが役割で、
実際に直すのはエージェント側の仕事です。そのため MCP サーバは持たず、CLI と Agent Skill だけで
連携します（エージェントはシェルを実行できるので、その上に別プロトコルを重ねる必要がない）。

```bash
dowsing --help    # インターフェースの正本。コマンド・オプション・出力形式・終了コード・キャッシュ
```

[Agent Skill](./skills/dowsing/SKILL.md) は数値の解釈（何を言ってよくて、何を言っては
いけないか）を扱います。GitHub CLI 2.90 以降なら:

```bash
gh skill install yhay81/dowsing dowsing --agent claude-code --scope user
```

`claude-code` は `codex` / `cursor` / `github-copilot` / `opencode` などに置き換えられます。
エージェント自身にインストールさせるなら
[install-agent.md](https://dowsing.yhay81.com/install-agent.md) を読ませてください。

skill は入れた人のホストにしか届きません。**リポジトリ側**に置くなら:

```bash
npx dowsing init          # AGENTS.md に dowsing の使い方を追記する（--dry-run で下見）
```

これはリポジトリに乗って伝播するので、そこで作業する**あらゆるホストのエージェント**が読みます。

## CI 連携

```bash
dowsing check --min-file-health 3 --sarif dowsing.sarif  # 品質ゲート + Code Scanning
dowsing diff origin/main --markdown                    # リスク評価 + 複雑度の前後差分
```

GitHub Actions のテンプレートを [templates/github-actions/](./templates/github-actions/) に同梱しています。

> ⚠️ **`fetch-depth: 0` が必須です。** dowsing は git 履歴から変更頻度を計算するため、
> shallow clone では churn / hotspot / coupling がすべて壊れます。

`check` は**既定では何も検査しません**。閾値を明示指定したものだけを見ます。
導入時はまず現状を測り、達成可能な値から少しずつ締めてください。

## 開発

ツールチェーンは [Vite+](https://viteplus.dev/)（`vp`）に統合し、パッケージマネージャは pnpm です。

```bash
pnpm install
pnpm run check    # 整形・リント・型チェック（oxfmt / oxlint / tsgolint）
pnpm run build
pnpm run test
pnpm run docs     # ドキュメントサイトをローカルで見る
```

バージョンは changesets で管理しています。公開パッケージは `dowsing` 1 つだけで、
挙動を変える変更には `pnpm run changeset` で changeset を添えてください。
方針の詳細は [docs/06-stack.md](./docs/06-stack.md#バージョニング方針) にあります。

## ライセンス

[MIT](./LICENSE)
