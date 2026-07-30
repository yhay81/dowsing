import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  buildReport,
  type ComplexityProxy,
  type YacsReport,
} from "@yacs/core";
import { Table } from "console-table-printer";
import pc from "picocolors";

export const TOOL_VERSION = "0.0.0";

export interface CommonOptions {
  since?: string;
  until?: string;
  complexity?: string;
  json?: boolean;
}

function asProxy(value: string | undefined): ComplexityProxy {
  if (value === "cyclomatic" || value === "cognitive" || value === "loc") {
    return value;
  }
  if (value !== undefined) {
    console.error(pc.yellow(`unknown --complexity "${value}" — using "loc"`));
  }
  return "loc";
}

export async function analyzeToReport(
  dir: string,
  opts: CommonOptions,
  quiet: boolean,
): Promise<YacsReport> {
  return buildReport(dir, {
    toolVersion: TOOL_VERSION,
    ...(opts.since !== undefined ? { since: opts.since } : {}),
    ...(opts.until !== undefined ? { until: opts.until } : {}),
    complexity: asProxy(opts.complexity),
    ...(quiet ? {} : { log: (line: string) => console.error(pc.dim(`  ${line}`)) }),
  });
}

function pct(v: number): string {
  return `${Math.round(v * 100)}pct`;
}

function hotspotTable(report: YacsReport, top: number): Table {
  const table = new Table({
    columns: [
      { name: "#", alignment: "right" },
      { name: "file", alignment: "left" },
      { name: "score", alignment: "right" },
      { name: "freq", alignment: "right" },
      { name: "cx", alignment: "right" },
      { name: "commits", alignment: "right" },
      { name: "package", alignment: "left" },
    ],
  });
  report.files.slice(0, top).forEach((f, i) => {
    table.addRow(
      {
        "#": i + 1,
        file: f.path,
        score: f.hotspot.score.toFixed(3),
        freq: pct(f.hotspot.components.frequencyRank),
        cx: pct(f.hotspot.components.complexityRank),
        commits: f.hotspot.components.changeFrequency,
        package: f.package ?? "-",
      },
      { color: f.hotspot.score > 0.5 ? "red" : undefined },
    );
  });
  return table;
}

export interface AnalyzeCommandOptions extends CommonOptions {
  out?: string;
  top?: string;
}

export async function runAnalyze(
  dir: string,
  opts: AnalyzeCommandOptions,
): Promise<void> {
  const json = opts.json ?? false;
  const report = await analyzeToReport(dir, opts, json);

  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const outPath = resolve(dir, opts.out ?? join(".yacs", "yacs.json"));
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);

  const { workspace } = report;
  const tools = [
    workspace.tools.turborepo ? "Turborepo" : null,
    workspace.tools.nx ? "Nx" : null,
  ].filter((t): t is string => t !== null);
  console.log(
    `\n${pc.bold("yacs")} — workspace: ${pc.cyan(workspace.manager)}` +
      (tools.length > 0 ? ` (${tools.join(", ")})` : "") +
      ` / packages: ${pc.bold(String(workspace.packages.length))}` +
      ` / files: ${pc.bold(String(report.files.length))}`,
  );

  const top = Number(opts.top ?? 10);
  if (report.files.some((f) => f.hotspot.score > 0)) {
    console.log(pc.bold(`\n⚠ Top hotspots (complexity=${report.config.complexity}):`));
    hotspotTable(report, top).printTable();
  } else {
    console.log(
      pc.dim("\nhotspot なし（git 履歴がないか、期間内の変更がありません）"),
    );
  }
  console.log(pc.dim(`report: ${outPath}`));
  console.log(
    pc.dim(
      "スコアの式・除外基準は docs/04-metrics.md / docs/09-pitfalls.md（すべて公開・設定可能）",
    ),
  );
}

export interface HotspotsCommandOptions extends CommonOptions {
  top?: string;
}

export async function runHotspots(
  dir: string,
  opts: HotspotsCommandOptions,
): Promise<void> {
  const json = opts.json ?? false;
  const report = await analyzeToReport(dir, opts, json);
  const top = Number(opts.top ?? 15);

  if (json) {
    const rows = report.files.slice(0, top).map((f) => ({
      path: f.path,
      package: f.package,
      score: f.hotspot.score,
      components: f.hotspot.components,
    }));
    process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    return;
  }
  console.log(
    pc.bold(`\nHotspots — top ${top} (complexity=${report.config.complexity})`),
  );
  hotspotTable(report, top).printTable();
  if (report.meta.git !== null) {
    const e = report.meta.git.exclusions;
    console.log(
      pc.dim(
        `since ${report.meta.git.since} / ${report.meta.git.commitCount} commits | excluded: ${e.merges} merge, ${e.bots} bot, ${e.formatOnly} format-only`,
      ),
    );
  }
}
