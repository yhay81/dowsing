#!/usr/bin/env node
import { Command } from "commander";
import { runAnalyze, runCoupling, runHotspots, runReport } from "./analyze.js";
import { TOOL_VERSION } from "./version.js";
import { runWhy } from "./why.js";
import { runDiagnose, runFix } from "./loop.js";
import { runHealth, runKnowledge } from "./knowledge.js";
import { runCheck, runDiff } from "./ci.js";

const program = new Command();

program
  .name("dowse")
  .description(
    "Behavioral code analysis for TypeScript monorepos — hotspot / coupling / risk",
  )
  .version(TOOL_VERSION);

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

program
  .command("analyze")
  .description("ワークスペースを解析して dowse.json を生成し、要約を表示する")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option(...minDegreeOption)
  .option(...minSharedOption)
  .option(...calibrateOption)
  .option(...verifyChurnOption)
  .option("--top <n>", "表示する hotspot 件数", "10")
  .option("--out <path>", "dowse.json の出力先（既定: .dowse/dowse.json)")
  .option("--json", "dowse.json を標準出力へ（ファイルは書かない）", false)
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
  $ dowse coupling --hidden               # 依存のない共変更だけを見る
  $ dowse coupling --hidden --min-degree 15   # 閾値を下げて見落としを拾う`,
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
  .addHelpText(
    "after",
    `
例:
  $ dowse health                        # パッケージ別 + 最悪ファイルの内訳
  $ dowse health --file src/foo.ts      # 1 ファイルの減点内訳を詳しく`,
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
  $ dowse why @acme/admin-web @acme/customer-web
  $ dowse why packages/ui src/api --since "6 months ago"`,
  )
  .action(runWhy);

program
  .command("report")
  .description("自己完結の単一 HTML レポートを生成する（共有可能）")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...untilOption)
  .option(...complexityOption)
  .option("--out <path>", "出力先（既定: .dowse/report.html）")
  .action(runReport);

program
  .command("diagnose")
  .description(
    "hotspot 上位を LLM で診断する（なぜ危険か・どう直すか・見積もり）。所見であり計測値ではない",
  )
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...complexityOption)
  .option("--top <n>", "診断する件数（コストが比例）", "3")
  .option("--model <model>", "使用するモデル")
  .option("--json", "JSON を標準出力へ", false)
  .action(runDiagnose);

program
  .command("fix")
  .description(
    "hotspot を実際に修正させ、検証し、複雑度の改善幅を実測する（既定は dry-run）",
  )
  .argument("[target]", "対象ファイル（省略時は hotspot 上位から選ぶ）")
  .option("--cwd <path>", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...complexityOption)
  .option("--top <n>", "target 省略時に対象とする件数", "1")
  .option(
    "--apply",
    "検証を通過した変更を作業ブランチに残す（既定は破棄）",
    false,
  )
  .option("--max-diff-lines <n>", "許容する変更行数の上限", "400")
  .option("--model <model>", "使用するモデル")
  .option("--skip-diagnosis", "診断を省略して直接修正させる", false)
  .option("--skip-verification", "型チェック・テストを省略（非推奨）", false)
  .option("--typecheck-command <script>", "型チェックの package.json script 名")
  .option("--test-command <script>", "テストの package.json script 名")
  .option("--json", "JSON を標準出力へ", false)
  .addHelpText(
    "after",
    `
安全弁:
  - 未コミットの変更があると実行しません
  - 作業は専用ブランチに隔離されます
  - 型チェックとテストは dowse 側で実行して検証します（エージェントの自己申告に依存しません）
  - 検証に失敗した変更、上限を超える変更は破棄されます
  - 既定は dry-run です。適用するには --apply を付けてください

例:
  $ dowse fix                          # 最上位の hotspot を dry-run で試す
  $ dowse fix src/foo.ts --apply       # 特定ファイルを直して残す`,
  )
  .action(runFix);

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
  .addHelpText(
    "after",
    `
既定では何も検査しません。閾値を明示的に指定したものだけを見ます。
導入時はまず現状を測り、達成可能な値から少しずつ締めることを推奨します。

例:
  $ dowse check --min-file-health 3
  $ dowse check --min-bus-factor 2 --sarif dowse.sarif`,
  )
  .action(runCheck);

program
  .command("diff")
  .description(
    "base からの変更がリスクの高い場所に触れているかを評価する（PR 向け）",
  )
  .argument("<base>", "比較元（ブランチ名 / コミット / origin/main など）")
  .option("--cwd <path>", "解析対象ディレクトリ", ".")
  .option("--head <ref>", "比較先（既定: HEAD）")
  .option(...sinceOption)
  .option("--markdown", "PR コメント用の Markdown を標準出力へ", false)
  .option("--out <path>", "Markdown をファイルへ出力")
  .option("--json", "JSON を標準出力へ", false)
  .addHelpText(
    "after",
    `
例:
  $ dowse diff origin/main
  $ dowse diff origin/main --markdown        # PR コメント用`,
  )
  .action(runDiff);

program
  .command("mcp")
  .description(
    "MCP サーバとして起動する（stdio）。コーディングエージェント向け",
  )
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option(...sinceOption)
  .option(...complexityOption)
  .action(
    async (dir: string, opts: { since?: string; complexity?: string }) => {
      const { startDowseMcpStdio } = await import("@dowse/mcp");
      await startDowseMcpStdio({
        rootDir: dir,
        ...(opts.since !== undefined ? { since: opts.since } : {}),
        ...(opts.complexity === "cyclomatic" || opts.complexity === "cognitive"
          ? { complexity: opts.complexity }
          : {}),
      });
    },
  );

await program.parseAsync();
