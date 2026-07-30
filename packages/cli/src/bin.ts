#!/usr/bin/env node
import { Command } from "commander";
import {
  runAnalyze,
  runCoupling,
  runHotspots,
  runReport,
  TOOL_VERSION,
} from "./analyze.js";
import { runWhy } from "./why.js";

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
const minDegreeOption = [
  "--min-degree <n>",
  "coupling の最小結合度（0-1 または % 表記。既定: 0.3）",
] as const;
const minSharedOption = [
  "--min-shared <n>",
  "coupling の最小共有コミット数（既定: 5）",
] as const;
const verifyChurnOption = [
  "--verify-churn [n]",
  "hotspot 上位 N 件の churn を AST 比較で検証し、リネーム・整形だけの偽 churn を見分ける（既定: 20）",
] as const;

program
  .command("analyze")
  .description("ワークスペースを解析して yacs.json を生成し、要約を表示する")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option(...minDegreeOption)
  .option(...minSharedOption)
  .option(...verifyChurnOption)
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
  .option(...verifyChurnOption)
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
  .option(...minDegreeOption)
  .option(...minSharedOption)
  .option("--top <n>", "表示件数", "20")
  .option("--hidden", "隠れた結合のみ表示", false)
  .option("--files", "ファイル粒度の coupling も表示", false)
  .option("--json", "JSON を標準出力へ", false)
  .addHelpText(
    "after",
    `
例:
  $ yacs coupling --hidden               # 依存のない共変更だけを見る
  $ yacs coupling --hidden --min-degree 15   # 閾値を下げて見落としを拾う`,
  )
  .action(runCoupling);

program
  .command("why")
  .description(
    "2 つの対象が「なぜ」一緒に変わるのかを説明する（共変更するファイルの組・代表コミット）",
  )
  .argument("<a>", "パッケージ名 / ファイルパス / ディレクトリ")
  .argument("<b>", "パッケージ名 / ファイルパス / ディレクトリ")
  .option("--cwd <path>", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option("--top <n>", "表示するファイル件数", "10")
  .option("--commits <n>", "表示する代表コミット件数", "10")
  .option("--json", "JSON を標準出力へ", false)
  .addHelpText(
    "after",
    `
例:
  $ yacs why @acme/admin-web @acme/customer-web
  $ yacs why packages/ui src/api --since "6 months ago"`,
  )
  .action(runWhy);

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
