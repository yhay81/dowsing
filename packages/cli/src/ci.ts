import { writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  assessDiff,
  evaluateGate,
  renderDiffMarkdown,
  toSarif,
  type DowsingConfig,
  type GateThresholds,
} from "./core/index.js";
import { Table } from "console-table-printer";
import pc from "picocolors";
import {
  analyzeToReport,
  resolveConfig,
  type CommonOptions,
} from "./analyze.js";

/** CI 連携（品質ゲート / PR 差分評価 / SARIF）。docs/08-cli.md */

export interface CheckCommandOptions extends CommonOptions {
  minPackageHealth?: string;
  minFileHealth?: string;
  maxHotspot?: string;
  minBusFactor?: string;
  maxHiddenCoupling?: string;
  sarif?: string;
}

/**
 * 品質ゲートの閾値。CLI フラグ > 設定ファイルの `check` の順で、
 * 明示指定が勝つ。どちらにも無いルールは**検査しない**（既定で落とさない原則）。
 */
function parseThresholds(
  opts: CheckCommandOptions,
  config: DowsingConfig,
): GateThresholds {
  const num = (v: string | undefined): number | undefined =>
    v === undefined ? undefined : Number(v);
  return {
    ...config.check,
    ...(num(opts.minPackageHealth) !== undefined
      ? { minPackageHealth: num(opts.minPackageHealth) }
      : {}),
    ...(num(opts.minFileHealth) !== undefined
      ? { minFileHealth: num(opts.minFileHealth) }
      : {}),
    ...(num(opts.maxHotspot) !== undefined
      ? { maxHotspotScore: num(opts.maxHotspot) }
      : {}),
    ...(num(opts.minBusFactor) !== undefined
      ? { minBusFactor: num(opts.minBusFactor) }
      : {}),
    ...(num(opts.maxHiddenCoupling) !== undefined
      ? { maxHiddenCoupling: num(opts.maxHiddenCoupling) }
      : {}),
  };
}

export async function runCheck(
  dir: string,
  opts: CheckCommandOptions,
): Promise<void> {
  const json = opts.json ?? false;
  const config = await resolveConfig(dir, opts, json);
  const report = await analyzeToReport(dir, opts, json, config);
  const thresholds = parseThresholds(opts, config);
  const result = evaluateGate(report, thresholds);

  if (opts.sarif !== undefined) {
    const sarifPath = resolve(dir, opts.sarif);
    await mkdir(dirname(sarifPath), { recursive: true });
    await writeFile(sarifPath, `${JSON.stringify(toSarif(report), null, 2)}\n`);
    if (!json) console.error(pc.dim(`  SARIF: ${sarifPath}`));
  }

  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.checkedRules === 0) {
    console.log(
      pc.yellow(
        "\n閾値が指定されていないため何も検査していません（既定では何も落としません）。",
      ),
    );
    console.log(
      pc.dim(
        "  例: dowsing check --min-file-health 3 --min-bus-factor 2\n" +
          "  現状を測ってから、達成可能な閾値で始めることを推奨します。",
      ),
    );
    return;
  } else if (result.passed) {
    console.log(
      pc.green(`\n✓ 品質ゲート通過（${result.checkedRules} ルールを検査）`),
    );
  } else {
    console.log(
      pc.red(
        `\n✗ ${result.violations.length} 件の違反（${result.checkedRules} ルールを検査）`,
      ),
    );
    const table = new Table({
      columns: [
        { name: "rule", alignment: "left" },
        { name: "target", alignment: "left" },
        { name: "actual", alignment: "right" },
        { name: "threshold", alignment: "right" },
      ],
    });
    for (const v of result.violations.slice(0, 30)) {
      table.addRow(
        {
          rule: v.rule,
          target: v.target,
          actual: v.actual,
          threshold: v.threshold,
        },
        { color: "red" },
      );
    }
    table.printTable();
    if (result.violations.length > 30) {
      console.log(pc.dim(`  他 ${result.violations.length - 30} 件`));
    }
  }

  if (!result.passed) process.exitCode = 1;
}

export interface DiffCommandOptions extends CommonOptions {
  cwd?: string;
  head?: string;
  markdown?: boolean;
  out?: string;
}

export async function runDiff(
  base: string,
  opts: DiffCommandOptions,
): Promise<void> {
  const dir = opts.cwd ?? ".";
  const json = opts.json ?? false;
  const report = await analyzeToReport(
    dir,
    opts,
    json || opts.markdown === true,
  );

  const assessment = await assessDiff({
    rootDir: dir,
    report,
    base,
    ...(opts.head !== undefined ? { head: opts.head } : {}),
  });

  if (json) {
    process.stdout.write(`${JSON.stringify(assessment, null, 2)}\n`);
    return;
  }

  const markdown = renderDiffMarkdown(assessment);
  if (opts.out !== undefined) {
    const outPath = resolve(dir, opts.out);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, `${markdown}\n`);
    console.error(pc.dim(`  Markdown: ${outPath}`));
    return;
  }
  if (opts.markdown === true) {
    process.stdout.write(`${markdown}\n`);
    return;
  }

  console.log(
    pc.bold(
      `\n${assessment.base}...${assessment.head}: ${assessment.changedFiles} ファイル変更` +
        `（解析対象 ${assessment.risky.length}、${assessment.touchedPackages.length} パッケージ）`,
    ),
  );
  if (assessment.risky.length === 0) {
    console.log(pc.dim("  解析対象の TypeScript ファイルは含まれていません"));
    return;
  }
  if (assessment.hotspotTouches > 0) {
    console.log(
      pc.yellow(
        `  ⚠ hotspot に ${assessment.hotspotTouches} 件触れています（レビューを厚めに）`,
      ),
    );
  }
  const table = new Table({
    columns: [
      { name: "file", alignment: "left" },
      { name: "hotspot", alignment: "right" },
      { name: "health", alignment: "right" },
      { name: "commits", alignment: "right" },
      { name: "変更行", alignment: "right" },
    ],
  });
  for (const r of assessment.risky.slice(0, 15)) {
    table.addRow(
      {
        file: r.path,
        hotspot: r.hotspotScore.toFixed(2),
        health: r.health.toFixed(1),
        commits: r.commits,
        変更行: r.changedLines,
      },
      { color: r.hotspotScore >= 0.6 ? "red" : undefined },
    );
  }
  table.printTable();

  // 予測（hotspot ランキング）ではなく実測。改善しなかった場合もそのまま出す。
  const cx = assessment.complexity;
  if (cx.files.length > 0) {
    const signed = (n: number): string => (n > 0 ? `+${String(n)}` : String(n));
    const line =
      `  cognitive ${signed(cx.diff.cognitive)}` +
      ` / cyclomatic ${signed(cx.diff.cyclomatic)}` +
      ` / LoC ${signed(cx.diff.loc)}`;
    console.log(pc.bold("\n📉 複雑度の実測（base → head）:"));
    console.log(
      cx.diff.cognitive === 0
        ? pc.dim(`${line}（変化なし）`)
        : cx.improved
          ? pc.green(line)
          : pc.yellow(line),
    );
  }

  const hidden = assessment.missingCoupled.filter((c) => c.kind === "hidden");
  if (hidden.length > 0) {
    console.log(
      pc.bold("\n🔗 一緒に変わることが多いのに触れていないパッケージ:"),
    );
    for (const c of hidden.slice(0, 5)) {
      console.log(
        `  ${c.changed} → ${pc.bold(c.untouched)}` +
          pc.dim(
            ` (結合度 ${Math.round(c.degree * 100)}%, ${c.sharedCommits} 回の共変更)`,
          ),
      );
    }
    console.log(pc.dim("  変更が必要とは限りません。確認だけしてください。"));
  }
}
