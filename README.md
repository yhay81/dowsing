# dowse

> **Behavioral code analysis for TypeScript monorepos** — CodeScene が切り拓いた「振る舞いに基づくコード分析」を、TS/TSX モノレポに特化して、透明・OSS・DX 最優先で解き直すツール群。

名前はダウジング（地下の水脈を探り当てる）から。隠れた結合・偽の変更頻度・知識の偏りといった、**表からは見えないものを探り当てる**ツールです。

## これは何か

技術的負債は無限にあるが、時間は有限。**「どこから直せば一番効くのか？」** に答えるツール。

git の変更履歴とコード構造を掛け合わせ、「**頻繁に触る × 複雑な**コード（= hotspot）」を特定する。CodeScene の核心的洞察を踏襲しつつ、CodeScene が弱い領域で差別化する：

- 🧬 **TS の型システムを使う**唯一のツールを目指す（隠れた結合の検出、偽 churn の除外）
- 📦 **モノレポ / パッケージグラフを第一級**に扱う（Nx/Turborepo の affected を「リスク版」に）
- 🔍 **計算式を全公開**（CodeScene のブラックボックスに対する透明な Code Health）
- 🤖 **エージェントが第一の消費者**（MCP サーバ・Claude Code プラグインを最初から同梱）
- 🔁 **計測 → 診断 → 修正 → 効果実測の閉ループ**（`dowse fix` — 「効いた」を予測でなく実測で示す）
- ⚡ **`npx` 一発・ゼロコンフィグ**で DX を最優先

## ステータス

**Phase 0–4 実装済み**（3.9k コミット / 40 パッケージのモノレポでドッグフーディング済み）。

```bash
npx dowse analyze              # hotspot・パッケージリスク・隠れた結合
npx dowse coupling --hidden    # 依存関係がないのに一緒に変わるパッケージ
npx dowse why <a> <b>          # なぜ一緒に変わるのか（ファイル単位で）
npx dowse health               # Code Health と減点の完全な内訳
npx dowse knowledge            # bus factor（パッケージ単位）と off-boarding 影響
npx dowse analyze --verify-churn  # 変更頻度のうち何回が実質的な変更か
npx dowse fix                  # 直させて検証し、改善幅を実測（既定 dry-run）
npx dowse mcp                  # MCP サーバ（Claude Code から使う）
```

📖 **[dowse.yhay81.com](https://dowse.yhay81.com/)** — 使い方・メトリクスの式・各数値の出典
（[日本語](https://dowse.yhay81.com/ja/) / [简体中文](https://dowse.yhay81.com/zh/)）

`docs/` はこのツールをどう設計したかの記録です。使い方ではなく、
なぜこうなっているかを知りたい場合に読んでください。

- [docs/00-vision.md](./docs/00-vision.md) — ビジョンと差別化
- [docs/10-roadmap.md](./docs/10-roadmap.md) — 段階的な計画と各フェーズの実測結果
- [docs/README.md](./docs/README.md) — ドキュメント索引

## ターゲット

TS/TSX のモノレポ（pnpm / bun / npm / yarn workspaces, Nx, Turborepo, Vite+）。単一パッケージでも動く。CLI ファースト、可視化はブラウザ or 静的 HTML。

対象リポジトリの `node_modules` は要りません。git 履歴と TypeScript のソースだけを読みます。

## CI 連携

```bash
dowse check --min-file-health 3 --sarif dowse.sarif  # 品質ゲート + Code Scanning
dowse diff origin/main --markdown                    # PR コメント用のリスク評価
```

GitHub Actions のテンプレートを [templates/github-actions/](./templates/github-actions/) に同梱しています。

> ⚠️ **`fetch-depth: 0` が必須です。** dowse は git 履歴から変更頻度を計算するため、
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

バージョンは changesets で管理しています。4 パッケージは fixed（連動）で、
挙動を変える変更には `pnpm run changeset` で changeset を添えてください。
方針の詳細は [docs/06-stack.md](./docs/06-stack.md#バージョニング方針) にあります。

## ライセンス

[MIT](./LICENSE)
