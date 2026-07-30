import { discoverWorkspace } from "./discover/workspace.js";
import { SCHEMA_VERSION, yacsReportSchema, type YacsReport } from "./model/schema.js";

export interface BuildReportOptions {
  /** 出力の meta.generatedAt（テスト用に注入可能） */
  now?: Date;
  toolVersion?: string;
}

/**
 * 解析パイプラインの入口。Phase 0 では Discover のみ。
 * Collect / Compute が実装されるごとにここへ合流する。
 */
export async function buildReport(
  rootDir: string,
  options: BuildReportOptions = {},
): Promise<YacsReport> {
  const workspace = await discoverWorkspace(rootDir);
  const report: YacsReport = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      generatedAt: (options.now ?? new Date()).toISOString(),
      repoRoot: workspace.root,
      toolVersion: options.toolVersion ?? "0.0.0",
    },
    workspace: {
      manager: workspace.manager,
      tools: workspace.tools,
      packages: workspace.packages.map((p) => ({
        name: p.name,
        relDir: p.relDir,
        version: p.version,
        private: p.private,
        hasTsconfig: p.hasTsconfig,
      })),
    },
  };
  // 常に自スキーマで検証してから返す（透明性: 出力＝スキーマ）
  return yacsReportSchema.parse(report);
}
