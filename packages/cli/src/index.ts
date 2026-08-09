/**
 * `dowsing` パッケージのライブラリ入口。
 *
 * 公開するのは 2 つだけ。
 * 1. 設定ファイルを書くための `defineConfig`。
 * 2. AST 構造フィンガープリントエンジン（2026-08-09 に公開を決定）。
 *    偽 churn 分類は本プロジェクトで最も検証の効いた資産であり、
 *    「変更クラスの判定」は CLI の外でも使い道がある（別ツール noopcheck が
 *    最初の消費者）。diff ビューアがいつか同等の表示機能を持っても、
 *    決定的な判定 API として組み込める形はコモディティ化しない。
 *
 * 解析エンジンの残り（`src/core/`）は内部実装であり、公開 API ではない。
 * 消費者は CLI（コマンドと `--json`）を使う。
 */
export { defineConfig, type DowsingConfig } from "./core/index.js";
export {
  fingerprintSource,
  compareStructure,
  type StructureFingerprint,
  type StructuralVerdict,
} from "./core/ast/structure.js";
