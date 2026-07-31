import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
  ComplexityProxy,
  DowsingConfig,
  DowsingReport,
} from "./core/index.js";
import { buildReportCached, loadConfig, METRICS_URL } from "./core/index.js";
import { Table } from "console-table-printer";
import pc from "picocolors";
import { TOOL_VERSION } from "./version.js";

export interface CommonOptions {
  since?: string;
  until?: string;
  complexity?: string;
  json?: boolean;
  /** coupling の閾値（既定は docs/04-metrics.md の値。すべて仮説なので調整可） */
  minDegree?: string;
  minShared?: string;
  /** 偽 churn 検証の対象件数（hotspot 上位 N 件）。値なし指定なら true */
  verifyChurn?: string | boolean;
  /** health 閾値の校正に使う百分位（0-100）。値なし指定なら true（= 95） */
  calibrate?: string | boolean;
  /** `--no-cache` 指定で false が入る（commander の慣習） */
  cache?: boolean;
  /** キャッシュを無視して測り直す */
  refresh?: boolean;
  /** 設定ファイルのパス（省略時は dowsing.config.ts などを探す） */
  config?: string;
}

/** キャッシュを使ったことは必ず言う（黙って古い数字を出さない） */
function describeCacheAge(generatedAt: string): string {
  const ms = Date.now() - new Date(generatedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return generatedAt;
  const min = Math.round(ms / 60_000);
  if (min < 1) return "たった今";
  if (min < 60) return `${String(min)} 分前`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${String(hours)} 時間前`;
  return `${String(Math.round(hours / 24))} 日前`;
}

/**
 * `--calibrate` を百分位（0–1）に直す。値なし指定は p95。
 * 0–1 で渡された場合もそのまま受ける（`--calibrate 0.9` と `--calibrate 90` の両方）。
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
    // 30 のような百分率表記も受け付ける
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
 * 偽 churn 検証の対象件数を決める。
 * CLI からは文字列か（値なし指定の）true、設定ファイルからは数値か真偽値で来る。
 * 値なし指定の既定は上位 20 件（コストが件数に比例するので絞る）。
 */
function verifyChurnTop(
  value: string | number | boolean | undefined,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "boolean") return value ? 20 : 0;
  return Number(value);
}

/**
 * 設定ファイルを読む。CLI から使うすべてのコマンドの入口で 1 回だけ呼ぶ。
 * 壊れた設定は throw されるので、握りつぶさずそのまま落とす。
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
  // 設定が効いていることは見えるようにする（効いていないほうが有害）
  if (path !== null && !quiet) {
    console.error(pc.dim(`  設定: ${path}`));
  }
  return config;
}

/**
 * 解析オプションを組み立てる。優先順位は **CLI フラグ > 設定ファイル > 既定値**。
 * 明示指定が常に勝つので、設定ファイルの有無で CLI の意味が変わらない。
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
          `  キャッシュを使用（解析: ${describeCacheAge(generatedAt)}、同じ HEAD・同じ設定）。測り直すには --refresh`,
        ),
      );
    },
  };
  const since = opts.since ?? resolved.since;
  const until = opts.until ?? resolved.until;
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

function pct(v: number): string {
  return `${Math.round(v * 100)}pct`;
}

function hotspotTable(report: DowsingReport, top: number): Table {
  const verified = report.files.some((f) => f.churnVerification !== null);
  const columns = [
    { name: "#", alignment: "right" as const },
    { name: "file", alignment: "left" as const },
    { name: "score", alignment: "right" as const },
    { name: "freq", alignment: "right" as const },
    { name: "cx", alignment: "right" as const },
    { name: "commits", alignment: "right" as const },
    ...(verified ? [{ name: "real", alignment: "right" as const }] : []),
    { name: "package", alignment: "left" as const },
  ];
  const table = new Table({ columns });
  report.files.slice(0, top).forEach((f, i) => {
    const v = f.churnVerification;
    table.addRow(
      {
        "#": i + 1,
        file: f.path,
        score: f.hotspot.score.toFixed(3),
        freq: pct(f.hotspot.components.frequencyRank),
        cx: pct(f.hotspot.components.complexityRank),
        commits: f.hotspot.components.changeFrequency,
        ...(verified
          ? {
              real: v === null ? "-" : `${v.effectiveCommits}/${v.rawCommits}`,
            }
          : {}),
        package: f.package ?? "-",
      },
      { color: f.hotspot.score > 0.5 ? "red" : undefined },
    );
  });
  return table;
}

/** 偽 churn の検証結果を要約する（正直さ: 何をどう除外したかを示す） */
function printChurnVerification(report: DowsingReport): void {
  const verified = report.files.filter((f) => f.churnVerification !== null);
  if (verified.length === 0) return;

  let raw = 0;
  let effective = 0;
  let renameOnly = 0;
  let formatOnly = 0;
  let identical = 0;
  let unknown = 0;
  for (const f of verified) {
    const v = f.churnVerification;
    if (v === null) continue;
    raw += v.rawCommits;
    effective += v.effectiveCommits;
    renameOnly += v.breakdown["rename-only"];
    formatOnly += v.breakdown["format-only"];
    identical += v.breakdown.identical;
    unknown += v.breakdown.unknown;
  }
  const inflated = raw - effective;
  console.log(
    pc.bold(`\n🔍 Churn 検証（AST 比較, 上位 ${verified.length} ファイル）:`),
  );
  const parts = [
    renameOnly > 0 ? `リネーム ${renameOnly}` : null,
    formatOnly > 0 ? `整形のみ ${formatOnly}` : null,
    identical > 0 ? `内容不変（移動等） ${identical}` : null,
  ].filter((p): p is string => p !== null);
  console.log(
    `  ${raw} リビジョン中 ${pc.bold(String(effective))} が実質的な変更` +
      (inflated > 0
        ? pc.dim(`（${inflated} は偽 churn: ${parts.join(" / ")}）`)
        : pc.dim("（偽 churn なし）")),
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
        `  ⚠ ${f.path}: churn の ${Math.round((1 - v.effectiveRatio) * 100)}% は意味を変えない変更`,
      ),
    );
  }
  if (unknown > 0) {
    console.log(
      pc.dim(`  （${unknown} リビジョンは判定不能。実変更として数えています）`),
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

  const outPath = resolve(dir, opts.out ?? join(".dowsing", "dowsing.json"));
  await mkdir(dirname(outPath), { recursive: true });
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
      pc.bold(`\n⚠ Top hotspots (complexity=${report.config.complexity}):`),
    );
    hotspotTable(report, top).printTable();
  } else {
    console.log(
      pc.dim("\nhotspot なし（git 履歴がないか、期間内の変更がありません）"),
    );
  }

  printChurnVerification(report);
  printFindings(report, 6);

  const hidden =
    report.coupling?.packages.filter((p) => p.kind === "hidden") ?? [];
  if (hidden.length > 0) {
    console.log(
      pc.bold(
        `\n🔗 Hidden coupling — 依存関係がないのに同時に変更されるパッケージ (${hidden.length}):`,
      ),
    );
    couplingTable(hidden.slice(0, 5)).printTable();
  }

  console.log(pc.dim(`report: ${outPath}`));
  console.log(
    pc.dim(`スコアの式・除外基準はすべて公開・設定可能です: ${METRICS_URL}`),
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

export interface ReportCommandOptions extends CommonOptions {
  out?: string;
}

export async function runReport(
  dir: string,
  opts: ReportCommandOptions,
): Promise<void> {
  const { renderHtmlReport } = await import("./report-html.js");
  const report = await analyzeToReport(dir, opts, false);
  const outPath = resolve(dir, opts.out ?? join(".dowsing", "report.html"));
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, renderHtmlReport(report));
  console.log(`\n${pc.bold("report:")} ${outPath}`);
  console.log(
    pc.dim(
      "単一 HTML・外部依存なし。そのまま共有できます（データも埋め込み済み）",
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
      pc.yellow("git 履歴がないため change coupling を計算できません"),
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
        `  該当なし（--min-degree ${Math.round(
          report.coupling.filters.minDegree * 100,
        )} を下げる、--since を伸ばす、などで範囲を広げられます）`,
      ),
    );
  } else {
    couplingTable(packages.slice(0, top)).printTable();
    console.log(
      pc.dim(
        "hidden = 依存グラフに辺がないのに共変更（構造に現れない結合）。" +
          "type-only = 型でしか繋がっていない。",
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
        `${report.coupling.excludedLargeChangesets} 件の巨大 changeset(>${f.maxChangesetSize} files)を除外`,
    ),
  );
  console.log(
    pc.dim(
      "閾値は仮説です（docs/04-metrics.md）。活発なパッケージ同士は分母が大きく degree が下がるため、" +
        "--min-degree を下げると見落としを拾えます。",
    ),
  );
}
