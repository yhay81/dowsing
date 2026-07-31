import {
  detectExecutor,
  diagnoseHotspots,
  fixTarget,
  inspectWorkingTree,
  type DiagnosisRecord,
  type FixReport,
} from "@dowse/agent";
import { Table } from "console-table-printer";
import pc from "picocolors";
import { analyzeToReport, type CommonOptions } from "./analyze.js";

/**
 * 閉ループの CLI（docs/00-vision.md 賭け 6）。
 * `diagnose` は所見を出すだけ、`fix` は実際に直させて効果を実測する。
 * どちらもコストが発生するため、実行前に対象と概算を提示する。
 */

async function requireExecutor(): Promise<boolean> {
  const executor = await detectExecutor();
  if (executor.kind === "none") {
    console.error(pc.red(`\n${executor.detail}`));
    console.error(
      pc.dim(
        "Claude Code: https://claude.com/claude-code — インストール後 `claude` でログインしてください",
      ),
    );
    return false;
  }
  console.error(pc.dim(`  ${executor.detail}`));
  return true;
}

export interface DiagnoseCommandOptions extends CommonOptions {
  top?: string;
  model?: string;
}

export async function runDiagnose(
  dir: string,
  opts: DiagnoseCommandOptions,
): Promise<void> {
  const json = opts.json ?? false;
  if (!(await requireExecutor())) {
    process.exitCode = 1;
    return;
  }

  const report = await analyzeToReport(dir, opts, json);
  const top = Number(opts.top ?? 3);
  const targets = report.files.filter((f) => f.hotspot.score > 0).slice(0, top);

  if (targets.length === 0) {
    console.error(pc.yellow("診断対象の hotspot がありません"));
    return;
  }
  if (!json) {
    console.log(pc.bold(`\n診断対象 (hotspot 上位 ${targets.length} 件):`));
    for (const f of targets) console.log(`  - ${f.path}`);
    console.log(
      pc.dim(
        "1 ファイルあたり数十円程度の API コストが発生します（--top で件数を調整）\n",
      ),
    );
  }

  const { diagnoses, totalCostUsd } = await diagnoseHotspots({
    rootDir: dir,
    report,
    top,
    ...(opts.model !== undefined ? { model: opts.model } : {}),
    ...(json ? {} : { log: (line) => console.error(pc.dim(`  ${line}`)) }),
  });

  if (json) {
    process.stdout.write(
      `${JSON.stringify({ diagnoses, totalCostUsd }, null, 2)}\n`,
    );
    return;
  }
  printDiagnoses(diagnoses);
  console.log(pc.dim(`\n合計コスト: $${totalCostUsd.toFixed(3)}`));
  console.log(
    pc.dim(
      "これは LLM の所見であり計測値ではありません。決定的メトリクスは docs/04-metrics.md を参照。",
    ),
  );
}

function printDiagnoses(diagnoses: DiagnosisRecord[]): void {
  const EFFORT_LABEL: Record<string, string> = {
    small: "小（1時間以内）",
    medium: "中（半日）",
    large: "大（数日）",
  };
  for (const d of diagnoses) {
    console.log(`\n${pc.bold(pc.cyan(d.path))}`);
    console.log(`  ${pc.bold("なぜ危険か:")} ${d.whyRisky}`);
    console.log(
      `  ${pc.bold("見積もり:")} ${EFFORT_LABEL[d.estimatedEffort] ?? d.estimatedEffort}`,
    );
    if (d.refactorPlan.length > 0) {
      console.log(`  ${pc.bold("手順:")}`);
      for (const step of d.refactorPlan) {
        console.log(`    ${step.order}. ${step.action}`);
        console.log(pc.dim(`       ${step.rationale}`));
      }
    }
    if (d.risks.length > 0) {
      console.log(`  ${pc.bold("リスク:")}`);
      for (const r of d.risks) console.log(`    - ${r}`);
    }
    if (d.cautions.length > 0) {
      console.log(`  ${pc.bold("注意:")}`);
      for (const c of d.cautions) console.log(pc.dim(`    - ${c}`));
    }
  }
}

export interface FixCommandOptions extends CommonOptions {
  cwd?: string;
  top?: string;
  model?: string;
  apply?: boolean;
  maxDiffLines?: string;
  skipDiagnosis?: boolean;
  skipVerification?: boolean;
  typecheckCommand?: string;
  testCommand?: string;
}

const OUTCOME_LABEL: Record<FixReport["outcome"], string> = {
  applied: "適用",
  "reverted-verification-failed": "検証失敗 → 破棄",
  "reverted-too-large": "変更過大 → 破棄",
  "no-change": "変更なし",
  "aborted-dirty-tree": "中断（未コミット変更あり）",
  "agent-error": "エージェントエラー",
};

function printFixReports(reports: FixReport[], dryRun: boolean): void {
  console.log(pc.bold("\n=== 閉ループ結果 ==="));
  const table = new Table({
    columns: [
      { name: "target", alignment: "left" },
      { name: "結果", alignment: "left" },
      { name: "cognitive", alignment: "right" },
      { name: "cyclomatic", alignment: "right" },
      { name: "LoC", alignment: "right" },
      { name: "diff行", alignment: "right" },
      { name: "cost", alignment: "right" },
    ],
  });
  const signed = (n: number | undefined): string =>
    n === undefined ? "-" : `${n > 0 ? "+" : ""}${n}`;
  for (const r of reports) {
    const d = r.complexity?.diff;
    table.addRow(
      {
        target: r.target,
        結果: OUTCOME_LABEL[r.outcome],
        cognitive: signed(d?.cognitive),
        cyclomatic: signed(d?.cyclomatic),
        LoC: signed(d?.loc),
        diff行:
          r.diff === null ? "-" : String(r.diff.insertions + r.diff.deletions),
        cost: r.costUsd === null ? "-" : `$${r.costUsd.toFixed(2)}`,
      },
      {
        color:
          r.outcome === "applied"
            ? r.complexity?.improved === true
              ? "green"
              : "yellow"
            : r.outcome === "no-change"
              ? undefined
              : "red",
      },
    );
  }
  table.printTable();

  for (const r of reports) {
    console.log(`\n${pc.bold(r.target)}: ${r.summary}`);
    if (r.verification !== null) {
      const parts = [
        r.verification.typecheck === null
          ? null
          : `型チェック ${r.verification.typecheck.ok ? "✓" : "✗"}`,
        r.verification.tests === null
          ? null
          : `テスト ${r.verification.tests.ok ? "✓" : "✗"}`,
      ].filter((p): p is string => p !== null);
      if (parts.length > 0) console.log(pc.dim(`  検証: ${parts.join(" / ")}`));
      const failedOutput =
        r.verification.typecheck?.ok === false
          ? r.verification.typecheck.output
          : r.verification.tests?.ok === false
            ? r.verification.tests.output
            : null;
      if (failedOutput !== null && failedOutput.trim() !== "") {
        console.log(
          pc.dim(`  ${failedOutput.trim().split("\n").slice(-6).join("\n  ")}`),
        );
      }
    }
    if (r.branch !== null) {
      console.log(pc.dim(`  ブランチ: ${r.branch}`));
    }
  }

  const totalCost = reports.reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
  const improved = reports.filter(
    (r) => r.complexity?.improved === true,
  ).length;
  console.log(
    pc.bold(
      `\n合計: ${reports.length} 件中 ${improved} 件で複雑度が改善 / コスト $${totalCost.toFixed(2)}`,
    ),
  );
  if (dryRun) {
    console.log(
      pc.dim(
        "dry-run のためすべての変更は破棄されています。実際に適用するには --apply を付けてください。",
      ),
    );
  }
}

export async function runFix(
  targetArg: string | undefined,
  opts: FixCommandOptions,
): Promise<void> {
  const dir = opts.cwd ?? ".";
  const dryRun = opts.apply !== true;

  if (!(await requireExecutor())) {
    process.exitCode = 1;
    return;
  }

  // 安全弁: 作業ツリーが汚れていたら何もしない
  const tree = await inspectWorkingTree(dir);
  if (!tree.clean) {
    console.error(
      pc.red(
        `\n未コミットの変更が ${tree.dirtyFiles.length} 件あります。コミットまたは stash してから実行してください。`,
      ),
    );
    for (const f of tree.dirtyFiles.slice(0, 5))
      console.error(pc.dim(`  ${f}`));
    process.exitCode = 1;
    return;
  }

  let targets: string[];
  let diagnoses: DiagnosisRecord[] = [];
  const report = await analyzeToReport(dir, opts, false);

  if (targetArg !== undefined) {
    targets = [targetArg];
  } else {
    const top = Number(opts.top ?? 1);
    targets = report.files
      .filter((f) => f.hotspot.score > 0)
      .slice(0, top)
      .map((f) => f.path);
  }
  if (targets.length === 0) {
    console.error(pc.yellow("対象がありません"));
    return;
  }

  console.log(pc.bold(`\n対象 (${targets.length} 件):`));
  for (const t of targets) console.log(`  - ${t}`);
  console.log(
    dryRun
      ? pc.dim("\ndry-run: 修正 → 検証 → 効果計測を行い、変更は必ず破棄します")
      : pc.yellow("\n--apply: 検証を通過した変更は作業ブランチに残します"),
  );

  if (opts.skipDiagnosis !== true) {
    console.log(pc.dim("\n診断中..."));
    const result = await diagnoseHotspots({
      rootDir: dir,
      report,
      // 対象は既に決まっているので件数ではなくパスを渡す。
      // top だけ渡すと hotspot 上位が診断され、指定したファイルとは
      // 別のファイルの所見を根拠に修正させることになる
      paths: targets,
      ...(opts.model !== undefined ? { model: opts.model } : {}),
      log: (line) => console.error(pc.dim(`  ${line}`)),
    });
    diagnoses = result.diagnoses;
  }

  const reports: FixReport[] = [];
  for (const target of targets) {
    console.log(pc.bold(`\n--- ${target} ---`));
    reports.push(
      await fixTarget({
        rootDir: dir,
        target,
        ...(diagnoses.find((d) => d.path === target) !== undefined
          ? { diagnosis: diagnoses.find((d) => d.path === target) }
          : {}),
        dryRun,
        ...(opts.maxDiffLines !== undefined
          ? { maxDiffLines: Number(opts.maxDiffLines) }
          : {}),
        ...(opts.model !== undefined ? { model: opts.model } : {}),
        ...(opts.skipVerification === true ? { skipVerification: true } : {}),
        ...(opts.typecheckCommand !== undefined
          ? { typecheckCommand: opts.typecheckCommand }
          : {}),
        ...(opts.testCommand !== undefined
          ? { testCommand: opts.testCommand }
          : {}),
        log: (line) => console.error(pc.dim(`  ${line}`)),
      }),
    );
  }

  if (opts.json === true) {
    process.stdout.write(
      `${JSON.stringify({ reports, diagnoses }, null, 2)}\n`,
    );
    return;
  }
  printFixReports(reports, dryRun);
}
