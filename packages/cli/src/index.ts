/**
 * `dowsing` パッケージのライブラリ入口。
 *
 * 公開するのは**設定ファイルを書くために必要なものだけ**。
 * 解析エンジン（`src/core/`）は内部実装であり、公開 API ではない。
 * 消費者は CLI（コマンドと `--json`）を使う。
 */
export { defineConfig, type DowsingConfig } from "./core/index.js";
