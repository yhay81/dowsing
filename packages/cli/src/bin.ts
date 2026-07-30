#!/usr/bin/env node
import { Command } from "commander";
import {
  runAnalyze,
  runCoupling,
  runHotspots,
  runReport,
  TOOL_VERSION,
} from "./analyze.js";

const program = new Command();

program
  .name("yacs")
  .description(
    "Behavioral code analysis for TypeScript monorepos — hotspot / coupling / risk",
  )
  .version(TOOL_VERSION);

const sinceOption = ["--since <date>", 'git 履歴の開始（既定: "12 months ago"）'] as const;
const untilOption = ["--until <date>", "git 履歴の終了"] as const;
const complexityOption = [
  "--complexity <type>",
  "複雑度プロキシ: loc|cyclomatic|cognitive（既定: loc）",
] as const;

program
  .command("analyze")
  .description("ワークスペースを解析して yacs.json を生成し、要約を表示する")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option("--top <n>", "表示する hotspot 件数", "10")
  .option("--out <path>", "yacs.json の出力先（既定: .yacs/yacs.json)")
  .option("--json", "yacs.json を標準出力へ（ファイルは書かない）", false)
  .action(runAnalyze);

program
  .command("hotspots")
  .description("hotspot ランキングだけを素早く表示する")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option("--top <n>", "表示件数", "15")
  .option("--json", "JSON を標準出力へ", false)
  .action(runHotspots);

program
  .command("coupling")
  .description(
    "change coupling を表示する（--hidden で依存関係のない共変更＝隠れた結合のみ）",
  )
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option("--top <n>", "表示件数", "20")
  .option("--hidden", "隠れた結合のみ表示", false)
  .option("--files", "ファイル粒度の coupling も表示", false)
  .option("--json", "JSON を標準出力へ", false)
  .action(runCoupling);

program
  .command("report")
  .description("自己完結の単一 HTML レポートを生成する（共有可能）")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option("--out <path>", "出力先（既定: .yacs/report.html）")
  .action(runReport);

program
  .command("mcp")
  .description("MCP サーバとして起動する（stdio）。コーディングエージェント向け")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...complexityOption)
  .action(async (dir: string, opts: { since?: string; complexity?: string }) => {
    const { startYacsMcpStdio } = await import("@yacs/mcp");
    await startYacsMcpStdio({
      rootDir: dir,
      ...(opts.since !== undefined ? { since: opts.since } : {}),
      ...(opts.complexity === "cyclomatic" || opts.complexity === "cognitive"
        ? { complexity: opts.complexity }
        : {}),
    });
  });

await program.parseAsync();
