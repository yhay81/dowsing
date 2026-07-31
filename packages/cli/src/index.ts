/**
 * `dowse` パッケージのライブラリ入口。
 *
 * 公開するのは**設定ファイルを書くために必要なものだけ**。
 * 解析 API を使いたい場合は `@dowse/core` を直接依存してください
 * （こちらは CLI の付属物であり、API の安定性は CLI の都合に従います）。
 */
export { defineConfig, type DowseConfig } from "@dowse/core";
