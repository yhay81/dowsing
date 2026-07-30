import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  buildReport,
  type ComplexityProxy,
  type YacsReport,
} from "@yacs/core";

/**
 * @yacs/mcp — yacs の解析結果をコーディングエージェントへ公開する MCP サーバ。
 * エージェントが第一の消費者（docs/00-vision.md 賭け 4）。
 *
 * tools:
 * - yacs_hotspots: hotspot 上位 N 件（「次にどこを直すべきか」）
 * - yacs_file_metrics: 特定ファイルのメトリクス内訳（式の透明性）
 * - yacs_refresh: 解析キャッシュを破棄して再解析
 */

export const MCP_SERVER_NAME = "yacs" as const;

export interface YacsMcpOptions {
  rootDir: string;
  since?: string;
  complexity?: ComplexityProxy;
}

interface TextResult {
  content: { type: "text"; text: string }[];
  [key: string]: unknown;
}

function textResult(value: unknown): TextResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

/** 正直さ原則: 除外件数・期間などの解析条件を毎回応答に添える */
function analysisNote(report: YacsReport): Record<string, unknown> {
  return {
    complexityProxy: report.config.complexity,
    git:
      report.meta.git === null
        ? "no git history — churn/hotspot are degraded"
        : {
            since: report.meta.git.since,
            commitCount: report.meta.git.commitCount,
            excluded: report.meta.git.exclusions,
            shallowClone: report.meta.git.shallow,
          },
    formulas: "hotspot = rank(change_frequency) × rank(complexity) — docs/04-metrics.md",
  };
}

export function createYacsMcpServer(options: YacsMcpOptions): McpServer {
  let cached: Promise<YacsReport> | null = null;
  const getReport = (): Promise<YacsReport> => {
    cached ??= buildReport(options.rootDir, {
      ...(options.since !== undefined ? { since: options.since } : {}),
      ...(options.complexity !== undefined
        ? { complexity: options.complexity }
        : {}),
    });
    return cached;
  };

  const server = new McpServer({ name: MCP_SERVER_NAME, version: "0.0.0" });

  server.registerTool(
    "yacs_hotspots",
    {
      title: "Hotspot ranking",
      description:
        "リポジトリの hotspot（頻繁に変更される × 複雑なファイル）上位を返す。" +
        "リファクタリング対象の優先順位付けに使う。score = rank(change_frequency) × rank(complexity)。",
      inputSchema: {
        top: z.number().int().min(1).max(200).optional().describe("件数（既定 10）"),
        package: z.string().optional().describe("パッケージ名で絞り込み"),
      },
    },
    async ({ top, package: pkg }) => {
      const report = await getReport();
      let files = report.files.filter((f) => f.hotspot.score > 0);
      if (pkg !== undefined) files = files.filter((f) => f.package === pkg);
      const rows = files.slice(0, top ?? 10).map((f) => ({
        path: f.path,
        package: f.package,
        score: Number(f.hotspot.score.toFixed(4)),
        changeFrequency: f.hotspot.components.changeFrequency,
        complexity: f.hotspot.components.complexity,
        loc: f.loc,
        authors: f.churn?.authors ?? 0,
        lastChanged: f.churn?.lastChanged ?? null,
      }));
      return textResult({ hotspots: rows, note: analysisNote(report) });
    },
  );

  server.registerTool(
    "yacs_file_metrics",
    {
      title: "File metrics breakdown",
      description:
        "特定ファイルのメトリクス内訳（LoC・cyclomatic・cognitive・churn・hotspot スコアの構成要素）を返す。",
      inputSchema: {
        file: z.string().describe("リポジトリルートからの相対パス"),
      },
    },
    async ({ file }) => {
      const report = await getReport();
      const entry = report.files.find((f) => f.path === file);
      if (entry === undefined) {
        const candidates = report.files
          .filter((f) => f.path.includes(file))
          .slice(0, 5)
          .map((f) => f.path);
        return textResult({
          error: `file not found in analysis: ${file}`,
          didYouMean: candidates,
        });
      }
      return textResult({ file: entry, note: analysisNote(report) });
    },
  );

  server.registerTool(
    "yacs_refresh",
    {
      title: "Refresh analysis",
      description: "解析キャッシュを破棄して次回のクエリで再解析する。",
      inputSchema: {},
    },
    // eslint-disable-next-line @typescript-eslint/require-await
    async () => {
      cached = null;
      return textResult({ ok: true });
    },
  );

  return server;
}

/** stdio transport で MCP サーバを起動する（`yacs mcp` から呼ばれる） */
export async function startYacsMcpStdio(options: YacsMcpOptions): Promise<void> {
  const server = createYacsMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
