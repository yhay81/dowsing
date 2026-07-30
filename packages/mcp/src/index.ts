/**
 * @yacs/mcp — MCP サーバ（Phase 1 で実装）。
 *
 * 予定 tool（docs/10-roadmap.md Phase 1）:
 * - yacs_hotspots: hotspot 上位 N 件を返す
 * - yacs_file_metrics: ファイルのメトリクス内訳を返す
 * 実装時は @modelcontextprotocol/sdk を導入し、@yacs/core の buildReport / yacs.json を公開する。
 */
export const MCP_SERVER_NAME = "yacs" as const;
