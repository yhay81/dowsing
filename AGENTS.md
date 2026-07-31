# dowsing — エージェント向けの前提

## ツールチェーン

このリポジトリは **Vite+**（`vp`）に統合されています。Vite / Vitest / Rolldown /
tsdown / Oxlint / Oxfmt / タスクランナーが 1 つのスタックとして配布されるので、
個別のツールを直接呼ばないでください。ドキュメントは `node_modules/vite-plus/docs`
にローカルであります。

パッケージマネージャは **pnpm** です。

```bash
pnpm install      # 依存を入れる（リモートの変更を取り込んだら毎回）
pnpm run check    # 整形・リント・型チェック。--fix 相当は `vp check --fix`
pnpm run build    # vp run -r build
pnpm run test     # vp run -r test
pnpm run docs     # ドキュメントサイトをローカルで見る
```

### 知っておくべきこと

- **タスクは `vite.config.ts` に定義**しています（`package.json` の scripts ではありません）。
  vite.config.ts のタスクは既定でキャッシュされ、入出力が自動追跡されます。
  同じ名前を両方に置くことはできません。
- **テストの import は `vite-plus/test`** から。`vitest` から直接 import しないでください
  （Vite+ が版を固定しているので、直接依存すると二重に入ります）。
- **型チェックは tsgolint**（`vp check`）。各パッケージに `tsc` を叩く script はありません。
- **整形は oxfmt、`printWidth: 80`**。既存コードに合わせています。
- 挙動を変える変更には **changeset** を添えてください（`pnpm run changeset`）。
  公開パッケージは `dowsing` 1 つだけです（解析エンジンは
  `packages/cli/src/core/` の内部モジュール）。

## このプロジェクト特有の落とし穴

- **ソースに生の NUL バイトを書かない**。`\0` エスケープを使ってください。
  生で書くと git がファイルをバイナリ扱いし、`--numstat` が `-` を返して
  **そのファイルの churn がまるごと欠落**します（このツール自身の入力データが壊れます）。
- **AST の span は UTF-16 コードユニット単位**。`[...source]` で分割すると
  絵文字ごとに位置がずれます。`source.split("")` を使ってください。
- **`docs/` は設計の記録、`site/` はユーザー向けドキュメント**。両者は別物で、同期はしません。
  設計判断を変えたら `docs/` を、使い方が変わったら `site/` を直してください。
- **サイトは英語が正本**です。`site/` 直下が英語、`site/ja/` と `site/zh/` が翻訳。
  内容を変えたら 3 言語すべてを直してください（構成は完全に同一です）。
- 落とし穴の一覧は [docs/09-pitfalls.md](./docs/09-pitfalls.md) にあります。
  git 履歴を扱う変更をする前に読んでください。

## 検証

`pnpm run check` / `pnpm run build` / `pnpm run test` に加えて、**自分自身に対して実行**してください。
過去に実在のバグを 5 件、これで見つけています。

```bash
node packages/cli/dist/bin.mjs analyze --verify-churn
```

<!-- dowsing -->

## リファクタの優先順位

このリポジトリでは **dowsing** で「どこから直すと効くか」を決めます。
静的解析の警告を上から潰すのではなく、**頻繁に変更され、かつ複雑な**コードを優先します。

```bash
npx -y dowsing hotspots --json     # 変更頻度 × 複雑度の上位
npx -y dowsing coupling --hidden   # 依存関係がないのに一緒に変わるパッケージ
npx -y dowsing why <a> <b>         # なぜ一緒に変わるのか（ファイル単位で）
npx -y dowsing diff origin/main    # 変更前後で複雑度が実際にどう動いたか
```

- コマンドとオプションの正本は `npx -y dowsing --help`。記憶で書かずに読んでください。
- **score 0 のファイルは提案しない**（誰も触っていないので直しても返りがない）。
- dowsing はコードを直しません。直すのはあなたで、直したあと `dowsing diff` で効果を測ります。
- 数値の読み方: https://dowsing.yhay81.com/guide/reading-results

<!-- dowsing -->
