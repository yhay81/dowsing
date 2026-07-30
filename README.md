# yacs

> **Behavioral code analysis for TypeScript monorepos** — CodeScene が切り拓いた「振る舞いに基づくコード分析」を、TS/TSX モノレポに特化して、透明・OSS・DX 最優先で解き直すツール群。（名称は仮称）

## これは何か

技術的負債は無限にあるが、時間は有限。**「どこから直せば一番効くのか？」** に答えるツール。

git の変更履歴とコード構造を掛け合わせ、「**頻繁に触る × 複雑な**コード（= hotspot）」を特定する。CodeScene の核心的洞察を踏襲しつつ、CodeScene が弱い領域で差別化する：

- 🧬 **TS の型システムを使う**唯一のツールを目指す（隠れた結合の検出、偽 churn の除外）
- 📦 **モノレポ / パッケージグラフを第一級**に扱う（Nx/Turborepo の affected を「リスク版」に）
- 🔍 **計算式を全公開**（CodeScene のブラックボックスに対する透明な Code Health）
- 🤖 **エージェントが第一の消費者**（MCP サーバ・Claude Code プラグインを最初から同梱）
- 🔁 **計測 → 診断 → 修正 → 効果実測の閉ループ**（`yacs fix` — 「効いた」を予測でなく実測で示す）
- ⚡ **`npx` 一発・ゼロコンフィグ**で DX を最優先

## ステータス

🚧 **設計フェーズ**。実装はまだ。構想・調査・設計・計画は [docs/](./docs/) に集約している。

まず読むべきもの:
- [docs/00-vision.md](./docs/00-vision.md) — ビジョンと差別化
- [docs/10-roadmap.md](./docs/10-roadmap.md) — 段階的な計画
- [docs/README.md](./docs/README.md) — ドキュメント索引

## ターゲット

TS/TSX のモノレポ（pnpm / npm / yarn workspaces, Nx, Turborepo）。単一パッケージでも動く。CLI ファースト、可視化はブラウザ or 静的 HTML。

## ライセンス

未定（MIT を想定）。
