#!/usr/bin/env node
import { Command } from "commander";
import pc from "picocolors";
import { runAnalyze, runCoupling, runHotspots, runReport } from "./analyze.js";
import { TOOL_VERSION } from "./version.js";
import { runWhy } from "./why.js";
import { runHealth, runKnowledge } from "./knowledge.js";
import { runCheck, runDiff } from "./ci.js";
import { AGENT_NOTES } from "./agent-help.js";
import { runInit } from "./init.js";

const program = new Command();

program
  .name("dowsing")
  .description(
    "Behavioral code analysis for TypeScript monorepos — hotspot / coupling / risk",
  )
  .version(TOOL_VERSION)
  // エージェントの反射は `--help` なので、専用フラグを別に用意せず
  // `--help` の時点で必要な情報が揃っているようにする（agent-help.ts）。
  .addHelpText("after", AGENT_NOTES);

const sinceOption = [
  "--since <date>",
  'git 履歴の開始（既定: "12 months ago"）',
] as const;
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
const calibrateOption = [
  "--calibrate [percentile]",
  "health の閾値をこのリポジトリ自身の分布から決める（既定: 95）。絶対評価が相対評価に変わる点に注意",
] as const;
const configOption = [
  "--config <path>",
  "設定ファイル（省略時は dowsing.config.ts / .mts / .mjs / .js を探す）",
] as const;
const noCacheOption = [
  "--no-cache",
  "解析結果のキャッシュを使わない（.dowsing/cache）",
] as const;
const refreshOption = [
  "--refresh",
  "キャッシュを無視して測り直し、結果で上書きする",
] as const;

program
  .command("analyze")
  .description("ワークスペースを解析して dowsing.json を生成し、要約を表示する")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option(...minDegreeOption)
  .option(...minSharedOption)
  .option(...calibrateOption)
  .option(...verifyChurnOption)
  .option("--top <n>", "表示する hotspot 件数", "10")
  .option("--out <path>", "dowsing.json の出力先（既定: .dowsing/dowsing.json)")
  .option("--json", "dowsing.json を標準出力へ（ファイルは書かない）", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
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
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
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
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .addHelpText(
    "after",
    `
例:
  $ dowsing coupling --hidden               # 依存のない共変更だけを見る
  $ dowsing coupling --hidden --min-degree 15   # 閾値を下げて見落としを拾う`,
  )
  .action(runCoupling);

program
  .command("knowledge")
  .description(
    "ownership / bus factor を表示する（パッケージ単位で知識がどこに集中しているか）",
  )
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option("--top <n>", "表示件数", "15")
  .option("--json", "JSON を標準出力へ", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .action(runKnowledge);

program
  .command("health")
  .description(
    "Code Health と smell の内訳を表示する（式・閾値・重みはすべて公開）",
  )
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...calibrateOption)
  .option("--top <n>", "表示件数", "10")
  .option("--file <path>", "特定ファイルの内訳だけを表示")
  .option("--json", "JSON を標準出力へ", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .addHelpText(
    "after",
    `
例:
  $ dowsing health                        # パッケージ別 + 最悪ファイルの内訳
  $ dowsing health --file src/foo.ts      # 1 ファイルの減点内訳を詳しく`,
  )
  .action(runHealth);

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
  $ dowsing why @acme/admin-web @acme/customer-web
  $ dowsing why packages/ui src/api --since "6 months ago"`,
  )
  .action(runWhy);

program
  .command("report")
  .description("自己完結の単一 HTML レポートを生成する（共有可能）")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option("--out <path>", "出力先（既定: .dowsing/report.html）")
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .action(runReport);

program
  .command("init")
  .description(
    "このリポジトリで作業するエージェント向けに AGENTS.md へ dowsing の使い方を追記する",
  )
  .option("--cwd <path>", "対象ディレクトリ", ".")
  .option("--file <path>", "追記先（既定: AGENTS.md）")
  .option("--dry-run", "書き込まずに内容を表示する", false)
  .addHelpText(
    "after",
    `
skill は「dowsing を知っている人」のホストにしか入りませんが、AGENTS.md は
リポジトリに乗って伝播し、そこで動くあらゆるホストのエージェントが読みます。

何度実行しても増えません（dowsing のセクションだけを更新します）。

例:
  $ dowsing init
  $ dowsing init --dry-run          # 何が書かれるか先に見る
  $ dowsing init --file CLAUDE.md`,
  )
  .action(runInit);

program
  .command("check")
  .description(
    "品質ゲート。指定した閾値に違反があれば非ゼロ終了する（CI 向け）",
  )
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...complexityOption)
  .option("--min-file-health <n>", "ファイル health の下限")
  .option("--min-package-health <n>", "パッケージ health の下限")
  .option("--max-hotspot <n>", "hotspot スコアの上限（0-1）")
  .option("--min-bus-factor <n>", "パッケージ bus factor の下限")
  .option("--max-hidden-coupling <n>", "隠れた結合の件数上限")
  .option("--sarif <path>", "SARIF を出力（GitHub Code Scanning 用）")
  .option("--json", "JSON を標準出力へ", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .addHelpText(
    "after",
    `
既定では何も検査しません。閾値を明示的に指定したものだけを見ます。
導入時はまず現状を測り、達成可能な値から少しずつ締めることを推奨します。

例:
  $ dowsing check --min-file-health 3
  $ dowsing check --min-bus-factor 2 --sarif dowsing.sarif`,
  )
  .action(runCheck);

program
  .command("diff")
  .description(
    "base からの変更を評価する（PR 向け）。触れた場所のリスクと、複雑度が実際にどう動いたかを実測する",
  )
  .argument("<base>", "比較元（ブランチ名 / コミット / origin/main など）")
  .option("--cwd <path>", "解析対象ディレクトリ", ".")
  .option("--head <ref>", "比較先（既定: HEAD）")
  .option(...sinceOption)
  .option("--markdown", "PR コメント用の Markdown を標準出力へ", false)
  .option("--out <path>", "Markdown をファイルへ出力")
  .option("--json", "JSON を標準出力へ", false)
  .option(...configOption)
  .option(...noCacheOption)
  .option(...refreshOption)
  .addHelpText(
    "after",
    `
複雑度は base と head の両方を測り直して比較します。誰が変更したかは問いません
（リファクタが「効いた」かどうかを、予測ではなく実測で示すための数字です）。

例:
  $ dowsing diff origin/main
  $ dowsing diff origin/main --markdown        # PR コメント用`,
  )
  .action(runDiff);

// 設定ファイルの不備などは「何を直せばいいか」が message に入っている。
// スタックトレースを浴びせても人もエージェントも読む場所が増えるだけなので、
// 想定内の失敗は 1 行で出して終了コードで伝える。
try {
  await program.parseAsync();
} catch (error) {
  console.error(pc.red(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
