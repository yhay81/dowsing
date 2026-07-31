import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type { ComplexityProxy, DowseReport } from "@dowse/core";
import { buildReport, explainPair, verifyChurn } from "@dowse/core";

/**
 * @dowse/mcp — dowse の解析結果をコーディングエージェントへ公開する MCP サーバ。
 * エージェントが第一の消費者（docs/00-vision.md 賭け 4）。
 *
 * tools:
 * - dowse_hotspots: hotspot 上位 N 件（「次にどこを直すべきか」）
 * - dowse_file_metrics: 特定ファイルのメトリクス内訳（式の透明性）
 * - dowse_refresh: 解析キャッシュを破棄して再解析
 */

export const MCP_SERVER_NAME = "dowse" as const;

export interface DowseMcpOptions {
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
function analysisNote(report: DowseReport): Record<string, unknown> {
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
    formulas:
      "hotspot = rank(change_frequency) × rank(complexity) — docs/04-metrics.md",
  };
}

export function createDowseMcpServer(options: DowseMcpOptions): McpServer {
  let cached: Promise<DowseReport> | null = null;
  const getReport = (): Promise<DowseReport> => {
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
    "dowse_hotspots",
    {
      title: "Hotspot ranking",
      description:
        "リポジトリの hotspot（頻繁に変更される × 複雑なファイル）上位を返す。" +
        "リファクタリング対象の優先順位付けに使う。score = rank(change_frequency) × rank(complexity)。",
      inputSchema: {
        top: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("件数（既定 10）"),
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
    "dowse_file_metrics",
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
    "dowse_hidden_coupling",
    {
      title: "Hidden coupling between packages",
      description:
        "依存関係がないのに繰り返し同時に変更されているパッケージ対を返す。" +
        "構造に現れない結合なので、片方だけ変更すると壊れるリスクがある。" +
        "kind=hidden は依存グラフに辺なし、type-only は型でしか繋がっていない。",
      inputSchema: {
        top: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("件数（既定 20）"),
        includeObvious: z
          .boolean()
          .optional()
          .describe("依存のある自明な結合も含める（既定 false）"),
      },
    },
    async ({ top, includeObvious }) => {
      const report = await getReport();
      if (report.coupling === null) {
        return textResult({ error: "no git history — coupling unavailable" });
      }
      const rows = report.coupling.packages
        .filter((p) => includeObvious === true || p.kind === "hidden")
        .slice(0, top ?? 20)
        .map((p) => ({
          packages: [p.a, p.b],
          kind: p.kind,
          degree: Number(p.degree.toFixed(3)),
          sharedCommits: p.shared,
          revisions: [p.revisionsA, p.revisionsB],
          dependencyDirection: p.dependencyDirection,
        }));
      return textResult({
        coupling: rows,
        filters: report.coupling.filters,
        note: analysisNote(report),
      });
    },
  );

  server.registerTool(
    "dowse_explain_coupling",
    {
      title: "Explain why two targets co-change",
      description:
        "2 つの対象（パッケージ名 / ファイルパス / ディレクトリ）が「なぜ」一緒に変更されるのかを説明する。" +
        "実際に共変更しているファイルの組・関与ファイル・代表コミットを返すので、" +
        "結合の実体（コピーされたコード、暗黙のプロトコル、共通パターン）を特定できる。" +
        "dowse_hidden_coupling で見つけたペアの調査に使う。",
      inputSchema: {
        a: z.string().describe("パッケージ名 / ファイルパス / ディレクトリ"),
        b: z.string().describe("パッケージ名 / ファイルパス / ディレクトリ"),
        topFiles: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("既定 10"),
        topCommits: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("既定 10"),
      },
    },
    async ({ a, b, topFiles, topCommits }) => {
      const result = await explainPair(options.rootDir, a, b, {
        ...(options.since !== undefined ? { since: options.since } : {}),
        ...(topFiles !== undefined ? { topFiles } : {}),
        ...(topCommits !== undefined ? { topCommits } : {}),
      });
      if (result.sharedCommits === 0) {
        return textResult({
          ...result,
          hint: "共変更が見つかりません。対象名（パッケージ名 / パス）が正しいか確認してください。",
        });
      }
      return textResult(result);
    },
  );

  server.registerTool(
    "dowse_verify_churn",
    {
      title: "Verify whether churn is real",
      description:
        "指定ファイルの変更履歴を AST 比較し、変更頻度のうち何回が「意味のある変更」かを返す。" +
        "リネーム・整形・コメント修正・ファイル移動は行 diff 上は大きな変更に見えるが、" +
        "コードの構造は変わっていない。hotspot が高いファイルでも churn が偽物なら" +
        "リファクタの優先度は下がるので、上位候補を提案する前に確認する。",
      inputSchema: {
        files: z
          .array(z.string())
          .min(1)
          .max(20)
          .describe("リポジトリルートからの相対パス"),
        maxRevisions: z
          .number()
          .int()
          .min(2)
          .max(200)
          .optional()
          .describe("1 ファイルあたり遡るリビジョン数（既定 40）"),
      },
    },
    async ({ files, maxRevisions }) => {
      const verifications = await verifyChurn(options.rootDir, files, {
        ...(options.since !== undefined ? { since: options.since } : {}),
        ...(maxRevisions !== undefined ? { maxRevisions } : {}),
      });
      return textResult({
        verifications: [...verifications.values()].map((v) => ({
          path: v.path,
          rawCommits: v.rawCommits,
          effectiveCommits: v.effectiveCommits,
          effectiveRatio: Number(v.effectiveRatio.toFixed(3)),
          breakdown: v.breakdown,
        })),
        note: {
          verdicts: {
            changed: "意味のある変更",
            "rename-only": "識別子のリネームのみ（構造は不変）",
            "format-only": "空白・コメントのみ（AST は同一）",
            identical: "内容が完全に同一（ファイル移動など）",
            unknown: "判定不能。実変更として数えている（安全側）",
          },
          caveat:
            "型情報は使わず構文 AST の比較。unknown は実変更に含めているため effectiveCommits は過大評価側に倒れている。",
        },
      });
    },
  );

  server.registerTool(
    "dowse_package_risk",
    {
      title: "Package risk profile",
      description:
        "パッケージのリスク（hotspot / Code Health / bus factor）をまとめて返す。" +
        "あるパッケージを触る前や、担当者の異動・退職の影響を検討するときに使う。" +
        "bus factor が 1 なら知識がその 1 人に集中しており、抜けると保守できなくなる。",
      inputSchema: {
        package: z
          .string()
          .optional()
          .describe("パッケージ名。省略すると全パッケージをリスク順に返す"),
        top: z.number().int().min(1).max(50).optional().describe("既定 10"),
      },
    },
    async ({ package: pkg, top }) => {
      const report = await getReport();
      let packages = report.packages;
      if (pkg !== undefined)
        packages = packages.filter((p) => p.package === pkg);
      const rows = packages.slice(0, top ?? 10).map((p) => ({
        package: p.package,
        files: p.files,
        loc: p.loc,
        health: p.health === null ? null : Number(p.health.toFixed(2)),
        hotspotSum: Number(p.hotspotSum.toFixed(2)),
        busFactor: p.busFactor?.busFactor ?? null,
        keyDevelopers: p.busFactor?.keyDevelopers.slice(0, 3) ?? [],
      }));
      return textResult({
        packages: rows,
        note: {
          ...analysisNote(report),
          busFactor:
            "Avelino et al. の DOA + 貪欲法。1 なら知識が 1 人に集中。個人評価には使わないこと。",
          health:
            "health = 10 − Σ(weight × severity)、下限 1.0。式・閾値は全公開。",
        },
      });
    },
  );

  server.registerTool(
    "dowse_health_breakdown",
    {
      title: "Code Health breakdown for a file",
      description:
        "ファイルの Code Health が何点引かれているかを smell 単位で完全に分解して返す。" +
        "どの関数がどの閾値をどれだけ超えているかまで分かるので、修正対象を特定できる。" +
        "locBaselineScore は LoC だけで決めた場合のスコアで、差が小さいなら" +
        "その health は実質ファイル長の言い換えでしかない。",
      inputSchema: {
        file: z.string().describe("リポジトリルートからの相対パス"),
      },
    },
    async ({ file }) => {
      const report = await getReport();
      const entry = report.files.find((f) => f.path === file);
      if (entry === undefined) {
        return textResult({
          error: `file not found: ${file}`,
          didYouMean: report.files
            .filter((f) => f.path.includes(file))
            .slice(0, 5)
            .map((f) => f.path),
        });
      }
      return textResult({
        path: entry.path,
        health: entry.health,
        thresholds: report.config.healthThresholds,
        weights: report.config.healthWeights,
        note: "health = 10 − Σ(weight × severity)。閾値と重みは仮説であり調整可能。",
      });
    },
  );

  server.registerTool(
    "dowse_findings",
    {
      title: "Synthesized findings",
      description:
        "複数の指標が重なった「まず見るべき場所」を優先度順に返す。" +
        "リファクタリングの起点を尋ねられたら最初にこれを見る。",
      inputSchema: {
        top: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("件数（既定 10）"),
      },
    },
    async ({ top }) => {
      const report = await getReport();
      return textResult({
        findings: report.findings.slice(0, top ?? 10),
        note: analysisNote(report),
      });
    },
  );

  server.registerTool(
    "dowse_refresh",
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

/** stdio transport で MCP サーバを起動する（`dowse mcp` から呼ばれる） */
export async function startDowseMcpStdio(
  options: DowseMcpOptions,
): Promise<void> {
  const server = createDowseMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
