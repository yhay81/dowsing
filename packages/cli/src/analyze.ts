import { writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
  ComplexityProxy,
  DowsingConfig,
  DowsingReport,
} from "./core/index.js";
import {
  buildReportCached,
  ensureOutputDir,
  loadConfig,
  METRICS_URL,
  OUTPUT_DIR,
} from "./core/index.js";
import { Table } from "console-table-printer";
import pc from "picocolors";
import { TOOL_VERSION } from "./version.js";

export interface CommonOptions {
  since?: string;
  until?: string;
  /** Intrinsic window size in change units (default mode; default 1000) */
  window?: string;
  complexity?: string;
  json?: boolean;
  /** Coupling thresholds. Defaults are published; every one of them is a hypothesis you may tune. */
  minDegree?: string;
  minShared?: string;
  /** How many top hotspots to verify for inflated churn. `true` when the flag is given without a value. */
  verifyChurn?: string | boolean;
  /** Percentile (0-100) used to calibrate health thresholds. `true` when given without a value (= 95). */
  calibrate?: string | boolean;
  /** commander sets this to false when `--no-cache` is passed. */
  cache?: boolean;
  /** Ignore the cache and re-measure. */
  refresh?: boolean;
  /** Path to a config file. When omitted, dowsing.config.ts and friends are searched for. */
  config?: string;
}

/** Always say when a cached result was used — never pass stale numbers off as fresh ones. */
function describeCacheAge(generatedAt: string): string {
  const ms = Date.now() - new Date(generatedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return generatedAt;
  const min = Math.round(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${String(min)}m ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${String(hours)}h ago`;
  return `${String(Math.round(hours / 24))}d ago`;
}

/**
 * Normalise `--calibrate` to a percentile in 0–1. Given without a value it means p95.
 * A value already in 0–1 is taken as-is, so `--calibrate 0.9` and `--calibrate 90` both work.
 */
function calibratePercentile(
  value: string | boolean | undefined,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "boolean") return 0.95;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    console.error(pc.yellow(`unknown --calibrate "${value}" — using p95`));
    return 0.95;
  }
  return n > 1 ? n / 100 : n;
}

function couplingFilters(
  opts: CommonOptions,
  config: DowsingConfig,
): {
  minDegree?: number;
  minShared?: number;
} {
  const filters: { minDegree?: number; minShared?: number } = {
    ...config.coupling,
  };
  if (opts.minDegree !== undefined) {
    const value = Number(opts.minDegree);
    // Percentages like 30 are accepted too
    filters.minDegree = value > 1 ? value / 100 : value;
  }
  if (opts.minShared !== undefined) filters.minShared = Number(opts.minShared);
  return filters;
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

/**
 * Decide how many files to verify for inflated churn.
 * The CLI supplies a string (or `true` when the flag carries no value); a config
 * file supplies a number or boolean. The default for a bare flag is the top 20,
 * because the cost is proportional to the count.
 */
function verifyChurnTop(
  value: string | number | boolean | undefined,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "boolean") return value ? 20 : 0;
  return Number(value);
}

/**
 * Load the config file. Called exactly once at the entry point of every command.
 * A malformed config throws; let it propagate rather than swallowing it.
 */
export async function resolveConfig(
  dir: string,
  opts: CommonOptions,
  quiet: boolean,
): Promise<DowsingConfig> {
  const { config, path } = await loadConfig(
    dir,
    opts.config === undefined ? undefined : opts.config,
  );
  // Make it visible that a config took effect — silently ignoring one is worse
  if (path !== null && !quiet) {
    console.error(pc.dim(`  config: ${path}`));
  }
  return config;
}

/**
 * Assemble the analysis options. Precedence is **CLI flags > config file > defaults**.
 * An explicit flag always wins, so the presence of a config file never changes
 * what a given command line means.
 */
export async function analyzeToReport(
  dir: string,
  opts: CommonOptions,
  quiet: boolean,
  config?: DowsingConfig,
): Promise<DowsingReport> {
  const resolved = config ?? (await resolveConfig(dir, opts, quiet));
  const cacheOptions = {
    noCache: opts.cache === false,
    refresh: opts.refresh === true,
    onHit: ({ generatedAt }: { generatedAt: string }): void => {
      console.error(
        pc.dim(
          `  using cached analysis (from ${describeCacheAge(generatedAt)}; same HEAD, same options). Pass --refresh to re-measure`,
        ),
      );
    },
  };
  const since = opts.since ?? resolved.since;
  const until = opts.until ?? resolved.until;
  const maxCommitsRaw = opts.window ?? resolved.window;
  const maxCommits =
    maxCommitsRaw === undefined ? undefined : Number(maxCommitsRaw);
  const verify = verifyChurnTop(opts.verifyChurn ?? resolved.verifyChurn);
  const calibrate =
    calibratePercentile(opts.calibrate) ?? resolved.health?.calibrate;
  const health = {
    ...(resolved.health?.thresholds !== undefined
      ? { thresholds: resolved.health.thresholds }
      : {}),
    ...(resolved.health?.weights !== undefined
      ? { weights: resolved.health.weights }
      : {}),
    ...(calibrate !== undefined ? { calibrate } : {}),
  };
  return buildReportCached(
    dir,
    {
      toolVersion: TOOL_VERSION,
      ...(since !== undefined ? { since } : {}),
      ...(until !== undefined ? { until } : {}),
      ...(maxCommits !== undefined && Number.isFinite(maxCommits)
        ? { maxCommits }
        : {}),
      complexity: asProxy(opts.complexity ?? resolved.complexity),
      coupling: couplingFilters(opts, resolved),
      ...(verify !== undefined ? { verifyChurnTop: verify } : {}),
      ...(Object.keys(health).length > 0 ? { health } : {}),
      ...(quiet
        ? {}
        : { log: (line: string) => console.error(pc.dim(`  ${line}`)) }),
    },
    cacheOptions,
  );
}

/**
 * Ordered by change frequency — not by the composite score. The
 * rank(freq) x rank(size) product failed its own falsification harness
 * (site: /metrics/validation), so size appears as a cost column (loc) and
 * the score survives only as a trailing continuity column; each remaining
 * column is one decomposed axis the reader judges. JSON ordering is
 * unchanged (hotspot score, for compatibility).
 */
function hotspotTable(report: DowsingReport, top: number): Table {
  const verified = report.files.some((f) => f.churnVerification !== null);
  const columns = [
    { name: "#", alignment: "right" as const },
    { name: "file", alignment: "left" as const },
    { name: "commits", alignment: "right" as const },
    { name: "slices", alignment: "right" as const },
    { name: "rec", alignment: "right" as const },
    { name: "co-med", alignment: "right" as const },
    { name: "deps", alignment: "right" as const },
    { name: "loc", alignment: "right" as const },
    ...(verified ? [{ name: "real", alignment: "right" as const }] : []),
    { name: "score", alignment: "right" as const },
    { name: "package", alignment: "left" as const },
  ];
  const table = new Table({ columns });
  const decileCount = report.changeContext?.decileCount ?? null;
  const rows = [...report.files].sort(
    (a, b) =>
      (b.churn?.commits ?? 0) - (a.churn?.commits ?? 0) ||
      b.hotspot.score - a.hotspot.score ||
      (a.path < b.path ? -1 : 1),
  );
  rows.slice(0, top).forEach((f, i) => {
    const v = f.churnVerification;
    const cp = f.changePattern;
    table.addRow({
      "#": i + 1,
      file: f.path,
      commits: f.churn?.commits ?? "-",
      slices:
        cp === null || decileCount === null
          ? "-"
          : `${cp.activeDeciles}/${decileCount}`,
      rec: cp === null ? "-" : cp.recencyIndex,
      "co-med": cp === null ? "-" : (cp.coChangedFilesMedian ?? "-"),
      deps: f.graph.dependents,
      loc: f.loc,
      ...(verified
        ? {
            real: v === null ? "-" : `${v.effectiveCommits}/${v.rawCommits}`,
          }
        : {}),
      score: f.hotspot.score.toFixed(3),
      package: f.package ?? "-",
    });
  });
  return table;
}

/** Summarise churn verification. Honesty: show what was excluded and why. */
function printChurnVerification(report: DowsingReport): void {
  const verified = report.files.filter((f) => f.churnVerification !== null);
  if (verified.length === 0) return;

  let raw = 0;
  let effective = 0;
  let renameOnly = 0;
  let formatOnly = 0;
  let valueOnly = 0;
  let identical = 0;
  let unknown = 0;
  for (const f of verified) {
    const v = f.churnVerification;
    if (v === null) continue;
    raw += v.rawCommits;
    effective += v.effectiveCommits;
    renameOnly += v.breakdown["rename-only"];
    formatOnly += v.breakdown["format-only"];
    valueOnly += v.breakdown["value-only"];
    identical += v.breakdown.identical;
    unknown += v.breakdown.unknown;
  }
  const inflated = raw - effective;
  console.log(
    pc.bold(
      `\n🔍 Churn verification (AST comparison, top ${verified.length} files):`,
    ),
  );
  const parts = [
    renameOnly > 0 ? `${renameOnly} rename-only` : null,
    formatOnly > 0 ? `${formatOnly} formatting-only` : null,
    valueOnly > 0 ? `${valueOnly} value-bump-only` : null,
    identical > 0 ? `${identical} identical (moved, etc.)` : null,
  ].filter((p): p is string => p !== null);
  console.log(
    `  ${pc.bold(String(effective))} of ${raw} revisions were structural changes` +
      (inflated > 0
        ? pc.dim(` (${inflated} inflated: ${parts.join(" / ")})`)
        : pc.dim(" (no inflated churn)")),
  );
  const worst = verified
    .filter((f) => (f.churnVerification?.rawCommits ?? 0) >= 5)
    .sort(
      (a, b) =>
        (a.churnVerification?.effectiveRatio ?? 1) -
        (b.churnVerification?.effectiveRatio ?? 1),
    )
    .slice(0, 3);
  for (const f of worst) {
    const v = f.churnVerification;
    if (v === null || v.effectiveRatio >= 0.95) continue;
    console.log(
      pc.dim(
        `  ⚠ ${f.path}: ${Math.round((1 - v.effectiveRatio) * 100)}% of its churn changes no code structure`,
      ),
    );
  }
  if (unknown > 0) {
    console.log(
      pc.dim(
        `  (${unknown} revisions could not be classified and are counted as real changes)`,
      ),
    );
  }
}

const KIND_LABEL: Record<string, string> = {
  hidden: "hidden ⚠",
  "type-only": "type-only",
  "declared-only": "declared",
  obvious: "obvious",
};

function couplingTable(
  rows: NonNullable<DowsingReport["coupling"]>["packages"],
): Table {
  const table = new Table({
    columns: [
      { name: "a", alignment: "left" },
      { name: "b", alignment: "left" },
      { name: "degree", alignment: "right" },
      { name: "shared", alignment: "right" },
      { name: "kind", alignment: "left" },
    ],
  });
  for (const row of rows) {
    table.addRow(
      {
        a: row.a,
        b: row.b,
        degree: `${Math.round(row.degree * 100)}%`,
        shared: row.shared,
        kind: KIND_LABEL[row.kind] ?? row.kind,
      },
      { color: row.kind === "hidden" ? "red" : undefined },
    );
  }
  return table;
}

function printFindings(report: DowsingReport, limit: number): void {
  if (report.findings.length === 0) return;
  console.log(pc.bold("\n📌 Top findings (where to look first):"));
  for (const f of report.findings.slice(0, limit)) {
    const icon =
      f.kind === "hidden-coupling"
        ? "🔗"
        : f.kind === "hotspot-package"
          ? "📦"
          : "🔥";
    console.log(`  ${icon} ${pc.bold(f.target)} — ${f.summary}`);
  }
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

  const outPath = resolve(dir, opts.out ?? join(OUTPUT_DIR, "dowsing.json"));
  await ensureOutputDir(dirname(outPath));
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);

  const { workspace } = report;
  const tools = [
    workspace.tools.turborepo ? "Turborepo" : null,
    workspace.tools.nx ? "Nx" : null,
    workspace.tools.vitePlus ? "Vite+" : null,
  ].filter((t): t is string => t !== null);
  console.log(
    `\n${pc.bold("dowsing")} — workspace: ${pc.cyan(workspace.manager)}` +
      (tools.length > 0 ? ` (${tools.join(", ")})` : "") +
      ` / packages: ${pc.bold(String(workspace.packages.length))}` +
      ` / files: ${pc.bold(String(report.files.length))}`,
  );

  const top = Number(opts.top ?? 10);
  if (report.files.some((f) => f.hotspot.score > 0)) {
    console.log(
      pc.bold(
        `\n⚠ Most-changed files (complexity=${report.config.complexity}):`,
      ),
    );
    hotspotTable(report, top).printTable();
    console.log(
      pc.dim(
        "  ordered by change frequency; loc is a cost, not a multiplier — dowsing.yhay81.com/metrics/validation",
      ),
    );
  } else {
    console.log(
      pc.dim(
        "\nNo hotspots (no git history, or nothing changed in the window)",
      ),
    );
  }

  printChurnVerification(report);
  printFindings(report, 6);

  const hidden =
    report.coupling?.packages.filter((p) => p.kind === "hidden") ?? [];
  if (hidden.length > 0) {
    console.log(
      pc.bold(
        `\n🔗 Hidden coupling — packages that change together with no dependency (${hidden.length}):`,
      ),
    );
    couplingTable(hidden.slice(0, 5)).printTable();
  }

  console.log(pc.dim(`report: ${outPath}`));
  console.log(
    pc.dim(
      `Every formula and exclusion rule is published and configurable: ${METRICS_URL}`,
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
    pc.bold(
      `\nMost-changed files — top ${top} (complexity=${report.config.complexity})`,
    ),
  );
  hotspotTable(report, top).printTable();
  console.log(
    pc.dim(
      "  ordered by change frequency; loc is a cost, not a multiplier — dowsing.yhay81.com/metrics/validation",
    ),
  );
  if (report.meta.git !== null) {
    const e = report.meta.git.exclusions;
    const window =
      report.meta.git.since !== null
        ? `since ${report.meta.git.since}`
        : `last ${String(report.meta.git.windowCommits)} change units`;
    console.log(
      pc.dim(
        `${window} / ${report.meta.git.commitCount} commits | excluded: ${e.merges} merge, ${e.bots} bot, ${e.formatOnly} format-only`,
      ),
    );
  }
}

export interface ReportCommandOptions extends CommonOptions {
  out?: string;
}

export async function runReport(
  dir: string,
  opts: ReportCommandOptions,
): Promise<void> {
  const { renderHtmlReport } = await import("./report-html.js");
  const report = await analyzeToReport(dir, opts, false);
  const outPath = resolve(dir, opts.out ?? join(OUTPUT_DIR, "report.html"));
  await ensureOutputDir(dirname(outPath));
  await writeFile(outPath, renderHtmlReport(report));
  console.log(`\n${pc.bold("report:")} ${outPath}`);
  console.log(
    pc.dim(
      "A single HTML file with no external dependencies — data embedded, ready to share",
    ),
  );
}

export interface CouplingCommandOptions extends CommonOptions {
  top?: string;
  hidden?: boolean;
  files?: boolean;
}

export async function runCoupling(
  dir: string,
  opts: CouplingCommandOptions,
): Promise<void> {
  const json = opts.json ?? false;
  const report = await analyzeToReport(dir, opts, json);
  const top = Number(opts.top ?? 20);

  if (report.coupling === null) {
    console.error(
      pc.yellow("No git history, so change coupling cannot be computed"),
    );
    return;
  }

  const packages =
    opts.hidden === true
      ? report.coupling.packages.filter((p) => p.kind === "hidden")
      : report.coupling.packages;

  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          filters: report.coupling.filters,
          excludedLargeChangesets: report.coupling.excludedLargeChangesets,
          packages: packages.slice(0, top),
          ...(opts.files === true
            ? { files: report.coupling.files.slice(0, top) }
            : {}),
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  console.log(
    pc.bold(
      `\nPackage change coupling${opts.hidden === true ? " — hidden only" : ""} (top ${top})`,
    ),
  );
  if (packages.length === 0) {
    console.log(
      pc.dim(
        `  Nothing matched. Widen the search by lowering --min-degree ${Math.round(
          report.coupling.filters.minDegree * 100,
        )} or widening the window (--window, or --since for a calendar range).`,
      ),
    );
  } else {
    couplingTable(packages.slice(0, top)).printTable();
    console.log(
      pc.dim(
        "hidden = co-changed with no edge in the dependency graph (coupling the structure does not show). " +
          "type-only = connected through types only.",
      ),
    );
  }

  if (opts.files === true) {
    console.log(pc.bold(`\nFile change coupling (top ${top})`));
    const table = new Table({
      columns: [
        { name: "a", alignment: "left" },
        { name: "b", alignment: "left" },
        { name: "degree", alignment: "right" },
        { name: "shared", alignment: "right" },
      ],
    });
    for (const row of report.coupling.files.slice(0, top)) {
      table.addRow({
        a: row.a,
        b: row.b,
        degree: `${Math.round(row.degree * 100)}%`,
        shared: row.shared,
      });
    }
    table.printTable();
  }

  const f = report.coupling.filters;
  console.log(
    pc.dim(
      `filters: minRevisions=${f.minRevisions} minShared=${f.minShared} minDegree=${f.minDegree} | ` +
        `${report.coupling.excludedLargeChangesets} large changesets (>${f.maxChangesetSize} files) excluded`,
    ),
  );
  console.log(
    pc.dim(
      "Thresholds are hypotheses. Busy packages have large denominators, which drags degree down, " +
        "so lowering --min-degree surfaces pairs you would otherwise miss.",
    ),
  );
}
