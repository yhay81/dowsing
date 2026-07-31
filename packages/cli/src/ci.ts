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

/** CI integration: quality gate, PR diff assessment, and SARIF. */

export interface CheckCommandOptions extends CommonOptions {
  minPackageHealth?: string;
  minFileHealth?: string;
  maxHotspot?: string;
  minBusFactor?: string;
  maxHiddenCoupling?: string;
  sarif?: string;
}

/**
 * Gate thresholds. A CLI flag beats the config file's `check` block; explicit
 * always wins. A rule named in neither is **not checked** — nothing fails by default.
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
        "\nNo thresholds were given, so nothing was checked (nothing fails by default).",
      ),
    );
    console.log(
      pc.dim(
        "  e.g. dowsing check --min-file-health 3 --min-bus-factor 2\n" +
          "  Measure where you are first, then start from a threshold you can pass.",
      ),
    );
    return;
  } else if (result.passed) {
    console.log(
      pc.green(
        `\n✓ quality gate passed (${result.checkedRules} ${result.checkedRules === 1 ? "rule" : "rules"} checked)`,
      ),
    );
  } else {
    console.log(
      pc.red(
        `\n✗ ${result.violations.length} ${result.violations.length === 1 ? "violation" : "violations"} (${result.checkedRules} ${result.checkedRules === 1 ? "rule" : "rules"} checked)`,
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
      console.log(pc.dim(`  and ${result.violations.length - 30} more`));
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
      `\n${assessment.base}...${assessment.head}: ${assessment.changedFiles} files changed` +
        ` (${assessment.risky.length} analysed, across ${assessment.touchedPackages.length} packages)`,
    ),
  );
  if (assessment.risky.length === 0) {
    console.log(pc.dim("  No analysable TypeScript files are included"));
    return;
  }
  if (assessment.hotspotTouches > 0) {
    console.log(
      pc.yellow(
        `  ⚠ touches ${assessment.hotspotTouches} hotspots — review these closely`,
      ),
    );
  }
  const table = new Table({
    columns: [
      { name: "file", alignment: "left" },
      { name: "hotspot", alignment: "right" },
      { name: "health", alignment: "right" },
      { name: "commits", alignment: "right" },
      { name: "lines", alignment: "right" },
    ],
  });
  for (const r of assessment.risky.slice(0, 15)) {
    table.addRow(
      {
        file: r.path,
        hotspot: r.hotspotScore.toFixed(2),
        health: r.health.toFixed(1),
        commits: r.commits,
        lines: r.changedLines,
      },
      { color: r.hotspotScore >= 0.6 ? "red" : undefined },
    );
  }
  table.printTable();

  // A measurement, not the hotspot prediction. Report it as-is even when nothing improved.
  const cx = assessment.complexity;
  if (cx.files.length > 0) {
    const signed = (n: number): string => (n > 0 ? `+${String(n)}` : String(n));
    const line =
      `  cognitive ${signed(cx.diff.cognitive)}` +
      ` / cyclomatic ${signed(cx.diff.cyclomatic)}` +
      ` / LoC ${signed(cx.diff.loc)}`;
    console.log(pc.bold("\n📉 Measured complexity (base → head):"));
    console.log(
      cx.diff.cognitive === 0
        ? pc.dim(`${line} (unchanged)`)
        : cx.improved
          ? pc.green(line)
          : pc.yellow(line),
    );
  }

  const hidden = assessment.missingCoupled.filter((c) => c.kind === "hidden");
  if (hidden.length > 0) {
    console.log(
      pc.bold(
        "\n🔗 Packages that usually change alongside these, but were not touched:",
      ),
    );
    for (const c of hidden.slice(0, 5)) {
      console.log(
        `  ${c.changed} → ${pc.bold(c.untouched)}` +
          pc.dim(
            ` (degree ${Math.round(c.degree * 100)}%, ${c.sharedCommits} co-changes)`,
          ),
      );
    }
    console.log(pc.dim("  They may not need changing. Just check."));
  }
}
