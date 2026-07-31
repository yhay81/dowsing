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

**Phase 0–4 実装済み**（3.9k コミット / 40 パッケージのモノレポでドッグフーディング済み）。

```bash
npx yacs analyze              # hotspot・パッケージリスク・隠れた結合
npx yacs coupling --hidden    # 依存関係がないのに一緒に変わるパッケージ
npx yacs why <a> <b>          # なぜ一緒に変わるのか（ファイル単位で）
npx yacs health               # Code Health と減点の完全な内訳
npx yacs knowledge            # bus factor（パッケージ単位）と off-boarding 影響
npx yacs analyze --verify-churn  # 変更頻度のうち何回が実質的な変更か
npx yacs fix                  # 直させて検証し、改善幅を実測（既定 dry-run）
npx yacs mcp                  # MCP サーバ（Claude Code から使う）
```

まず読むべきもの:
- [docs/00-vision.md](./docs/00-vision.md) — ビジョンと差別化
- [docs/10-roadmap.md](./docs/10-roadmap.md) — 段階的な計画と各フェーズの実測結果
- [docs/README.md](./docs/README.md) — ドキュメント索引

## ターゲット

TS/TSX のモノレポ（pnpm / npm / yarn workspaces, Nx, Turborepo）。単一パッケージでも動く。CLI ファースト、可視化はブラウザ or 静的 HTML。

## ライセンス

未定（MIT を想定）。
