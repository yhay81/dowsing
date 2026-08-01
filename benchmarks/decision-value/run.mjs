#!/usr/bin/env node
/**
 * Decision-value harness (docs/11-validation-methodology.md).
 *
 * Does the top-20 menu concentrate the next year's avoidable cost better than
 * the alternatives a sceptical engineer already has (`wc -l`, `git log | sort`,
 * "what hurt last year")? Tier 1 of docs/11: a necessary-condition test, run
 * on every formula change.
 *
 *   node benchmarks/decision-value/run.mjs                 # all repositories
 *   node benchmarks/decision-value/run.mjs --repo vitejs/vite
 *   node benchmarks/decision-value/run.mjs --skip-analyze  # timeline-only populations
 *   node benchmarks/decision-value/run.mjs --json results.json
 *
 * Stage 1 (timeline extraction) is cached under cache/ and is
 * formula-independent; changing the formula re-runs only Stage 2 (docs/11
 * §12.3). Clones are shared with benchmarks/defect-prediction/.cache.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  SPEC,
  addMonthsUTC,
  isoToSec,
  median,
  signTestP,
} from "./lib/common.mjs";
import { extractTimeline } from "./lib/timeline.mjs";
import {
  PROXIES,
  buildCell,
  fixEpisodes,
  initiationContrast,
  jaccard,
  menuMetrics,
  menuOf,
  nullBand,
  subclaimContrast,
} from "./lib/evaluate.mjs";

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const CLI = join(repoRoot, "packages/cli/dist/bin.mjs");
const CLONES =
  process.env.DOWSING_BENCH_CACHE ?? join(here, "../defect-prediction/.cache");
const CACHE = join(here, "cache");

/** Frozen parameters (docs/11 Appendix A + addendum). */
const CONFIG = {
  splits: ["2024-11-01", "2025-02-01", "2025-05-01", "2025-08-01"],
  inputMonths: 12,
  outcomeMonthsList: [12, 6],
  ks: [20, 10],
  startISO: "2023-08-01", // earliest input start minus the 90 d rework buffer
  endISO: "2026-08-01",
  primary: { proxy: "p3b30", T: 12, k: 20 },
  densTolerance: -0.1,
  strictCoverageBand: [0.02, 0.5],
  jaccardFloor: 0.2,
};

const log = (msg) => process.stderr.write(`${msg}\n`);

async function git(cwd, args, maxBuffer = 256 * 1024 * 1024) {
  const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer });
  return stdout;
}

async function ensureClone(repo) {
  const dir = join(CLONES, repo.name.replace("/", "__"));
  if (existsSync(join(dir, ".git"))) return dir;
  await mkdir(dirname(dir), { recursive: true });
  log(`  cloning ${repo.url} (full history)`);
  await execFileAsync("git", ["clone", "--no-checkout", repo.url, dir], {
    maxBuffer: 64 * 1024 * 1024,
  });
  return dir;
}

// --- Stage 1 with cache ----------------------------------------------------
async function timelineFor(repo, clone) {
  const cachePath = join(
    CACHE,
    `${repo.name.replace("/", "__")}.timeline.json`,
  );
  const headRev = (await git(clone, ["rev-parse", "HEAD"])).trim();
  if (existsSync(cachePath)) {
    const cached = JSON.parse(await readFile(cachePath, "utf8"));
    if (
      cached.spec === SPEC &&
      cached.timeline.meta.headRev === headRev &&
      cached.timeline.meta.startISO === CONFIG.startISO &&
      cached.timeline.meta.endISO === CONFIG.endISO
    ) {
      log("  timeline: cache hit");
      return cached.timeline;
    }
  }
  const t0 = Date.now();
  const timeline = await extractTimeline(clone, {
    startISO: CONFIG.startISO,
    endISO: CONFIG.endISO,
    splitISOs: CONFIG.splits,
    log,
  });
  log(
    `  timeline: ${timeline.cus.length} CUs, ${timeline.files.length} file identities in ${Math.round((Date.now() - t0) / 1000)}s`,
  );
  await mkdir(CACHE, { recursive: true });
  await writeFile(cachePath, JSON.stringify({ spec: SPEC, timeline }));
  return timeline;
}

// --- dowsing analyze at a split (drive the CLI, docs/11 §12.3) -------------
async function analyzeAt(repo, clone, splitISO) {
  const cachePath = join(
    CACHE,
    `${repo.name.replace("/", "__")}.analyze2.${splitISO}.json`,
  );
  if (existsSync(cachePath))
    return JSON.parse(await readFile(cachePath, "utf8"));

  const splitSec = isoToSec(splitISO);
  const splitRev = (
    await git(clone, [
      "rev-list",
      "-1",
      "--first-parent",
      `--before=@${splitSec}`,
      "HEAD",
    ])
  ).trim();
  if (splitRev === "") return null;
  const worktree = join(CACHE, `wt-${repo.name.replace("/", "__")}`);
  await rm(worktree, { recursive: true, force: true });
  await git(clone, ["worktree", "prune"]);
  await git(clone, ["worktree", "add", "--detach", worktree, splitRev]);
  try {
    const t0 = Date.now();
    const { stdout } = await execFileAsync(
      process.execPath,
      [
        CLI,
        "analyze",
        "--json",
        "--no-cache",
        "--since",
        addMonthsUTC(splitISO, -CONFIG.inputMonths),
        "--until",
        splitISO,
      ],
      { cwd: worktree, maxBuffer: 1024 * 1024 * 1024 },
    );
    const report = JSON.parse(stdout);
    const slim = {
      splitRev,
      files: report.files
        .filter(
          (f) =>
            /\.(ts|tsx|mts|cts)$/.test(f.path) && !f.path.endsWith(".d.ts"),
        )
        .map((f) => ({
          path: f.path,
          churn: f.churn?.commits ?? 0,
          loc: f.loc,
          cognitive: f.complexity?.cognitive ?? null,
          hotspot: { score: f.hotspot?.score ?? 0 },
          complexity: { cognitive: f.complexity?.cognitive ?? null },
          graph: f.graph ?? null,
        })),
    };
    log(
      `  analyze ${splitISO}: ${slim.files.length} files in ${Math.round((Date.now() - t0) / 1000)}s`,
    );
    await writeFile(cachePath, JSON.stringify(slim));
    return slim;
  } catch (error) {
    log(
      `  analyze ${splitISO} FAILED: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`,
    );
    return null;
  } finally {
    await git(clone, ["worktree", "remove", "--force", worktree]).catch(
      () => {},
    );
  }
}

// --- Stage 2 per repository ------------------------------------------------
const TOOL_VARIANTS = ["hotspot_w6", "hotspot_w3", "hotspot_decay90"];

function evaluateCell(cell, repoName) {
  const rankingNames = Object.keys(cell.rankings);
  const menus = {};
  for (const name of rankingNames) {
    menus[name] = {};
    for (const k of CONFIG.ks)
      menus[name][k] = menuOf(cell, cell.rankings[name], k);
  }
  const toolName =
    cell.rankings.hotspot_cli !== undefined ? "hotspot_cli" : "hotspot";

  const metrics = {};
  for (const name of rankingNames) {
    metrics[name] = {};
    for (const k of CONFIG.ks) {
      metrics[name][k] = {};
      for (const proxy of PROXIES) {
        metrics[name][k][proxy] = menuMetrics(cell, menus[name][k], proxy);
      }
    }
  }

  // Null band + percentiles for the primary combo only (compute budget).
  const { proxy: pProxy, k: pK } = CONFIG.primary;
  const band =
    cell.outcomeMonths === CONFIG.primary.T
      ? nullBand(
          cell,
          pProxy,
          pK,
          `${repoName}|${cell.splitISO}|${pProxy}|${pK}`,
        )
      : null;
  const percentiles = {};
  if (band !== null) {
    for (const name of [
      toolName,
      "hotspot",
      "loc",
      "churn",
      `persist_${pProxy}`,
    ]) {
      const m = metrics[name]?.[pK]?.[pProxy];
      if (m === undefined || m === null) continue;
      percentiles[name] = {
        ocap: band.pctlOCap(m.ocap),
        dens: band.pctlDens(m.dens),
      };
    }
  }

  // Diagnostics.
  const pop = cell.population;
  const dormantIds = [...pop.keys()].filter(
    (id) => (cell.churn.w12.get(id) ?? 0) === 0,
  );
  const y = (id) => cell.outcome.mass.get(id)?.[pProxy] ?? 0;
  const dormantMass = dormantIds.reduce((a, id) => a + y(id), 0);
  const reach = cell.classes.reachable[pProxy];
  const born = cell.classes.born[pProxy];
  const cliAgreement =
    cell.rankings.hotspot_cli !== undefined
      ? jaccard(menus.hotspot_cli[20], menus.hotspot[20])
      : null;
  const strictShare =
    cell.outcome.coverage.cus === 0
      ? null
      : cell.outcome.coverage.strict / cell.outcome.coverage.cus;

  return {
    splitISO: cell.splitISO,
    T: cell.outcomeMonths,
    toolName,
    populationSize: pop.size,
    populationSource: cell.populationSource,
    popOnlyAnalyze: cell.popOnlyAnalyze,
    popOnlyTimeline: cell.popOnlyTimeline,
    coverage: cell.outcome.coverage,
    strictShare,
    strictDegenerate:
      strictShare === null ||
      strictShare < CONFIG.strictCoverageBand[0] ||
      strictShare > CONFIG.strictCoverageBand[1],
    dormantShare: pop.size === 0 ? null : dormantIds.length / pop.size,
    dormantMassShare: reach === 0 ? null : dormantMass / reach,
    bornMassShare: reach + born === 0 ? null : born / (reach + born),
    cliAgreement,
    menusPrimary: Object.fromEntries(
      [toolName, "loc", "churn", `persist_${pProxy}`].map((n) => [
        n,
        menus[n][pK].map((id) => pop.get(id).path),
      ]),
    ),
    menuIds: Object.fromEntries(
      [toolName, "hotspot"].map((n) => [n, menus[n][pK]]),
    ),
    metrics,
    percentiles,
  };
}

// --- aggregation across repositories --------------------------------------
const rel = (a, b) => {
  if (a === null || b === null) return null;
  const d = (a - b) / Math.max(b, 1e-9);
  return Math.max(-1, Math.min(10, d));
};

/**
 * Compare tool vs one baseline over all repos for (proxy, T, k).
 * Win rule (docs/11 §8 F1): sign-test victory on OCap with median relative
 * Dens loss above tolerance, or the same with the metrics swapped.
 */
function compare(repoResults, { proxy, T, k, baselineOf, ranking }) {
  const perRepo = [];
  for (const r of repoResults) {
    const dOcap = [];
    const dDens = [];
    const relOcap = [];
    const relDens = [];
    for (const cell of r.cells) {
      if (cell.T !== T) continue;
      const tool = cell.metrics[ranking ?? cell.toolName]?.[k]?.[proxy];
      const base = cell.metrics[baselineOf(proxy)]?.[k]?.[proxy];
      if (!tool || !base || tool.ocap === null || base.ocap === null) continue;
      dOcap.push(tool.ocap - base.ocap);
      dDens.push(tool.dens - base.dens);
      relOcap.push(rel(tool.ocap, base.ocap));
      relDens.push(rel(tool.dens, base.dens));
    }
    if (dOcap.length === 0) continue;
    perRepo.push({
      repo: r.repo,
      cells: dOcap.length,
      medianDOcap: median(dOcap),
      medianDDens: median(dDens),
      medianRelOcap: median(relOcap),
      medianRelDens: median(relDens),
    });
  }
  const n = perRepo.length;
  const winsOcap = perRepo.filter((r) => r.medianDOcap > 0).length;
  const winsDens = perRepo.filter((r) => r.medianDDens > 0).length;
  const pOcap = signTestP(winsOcap, n);
  const pDens = signTestP(winsDens, n);
  const medRelDens = median(perRepo.map((r) => r.medianRelDens));
  const medRelOcap = median(perRepo.map((r) => r.medianRelOcap));
  const winA =
    pOcap !== null && pOcap < 0.05 && medRelDens > CONFIG.densTolerance;
  const winB =
    pDens !== null && pDens < 0.05 && medRelOcap > CONFIG.densTolerance;
  return {
    perRepo,
    n,
    winsOcap,
    winsDens,
    pOcap,
    pDens,
    medRelOcap,
    medRelDens,
    win: winA || winB,
  };
}

function fmt(v, d = 3) {
  return v === null || v === undefined || Number.isNaN(v)
    ? "  -  "
    : v.toFixed(d);
}

// --- main ------------------------------------------------------------------
async function runRepo(repo, opts) {
  log(`\n=== ${repo.name}`);
  const clone = await ensureClone(repo);
  const timeline = await timelineFor(repo, clone);

  const analyzeBySplit = new Map();
  if (!opts.skipAnalyze) {
    for (const splitISO of CONFIG.splits) {
      const report = await analyzeAt(repo, clone, splitISO);
      if (report !== null) {
        analyzeBySplit.set(splitISO, {
          files: report.files,
          byPath: new Map(report.files.map((f) => [f.path, f])),
        });
      }
    }
  }

  const cells = [];
  for (const splitISO of CONFIG.splits) {
    for (const T of CONFIG.outcomeMonthsList) {
      const cell = buildCell(timeline, splitISO, {
        outcomeMonths: T,
        analyzeReport: analyzeBySplit.get(splitISO) ?? null,
      });
      cells.push(evaluateCell(cell, repo.name));
    }
  }

  // Menu stability (F4): adjacent primary-T menus of the tool.
  const primaryCells = cells
    .filter((c) => c.T === CONFIG.primary.T)
    .sort((a, b) => (a.splitISO < b.splitISO ? -1 : 1));
  const jaccards = [];
  for (let i = 1; i < primaryCells.length; i++) {
    const a = primaryCells[i - 1].menuIds[primaryCells[i - 1].toolName];
    const b = primaryCells[i].menuIds[primaryCells[i].toolName];
    const j = jaccard(a, b);
    if (j !== null) jaccards.push(j);
  }

  // Sub-claim (docs/11 §7) — needs analyze predictors.
  let subclaim = null;
  if (analyzeBySplit.size > 0) {
    const endSec = isoToSec(addMonthsUTC(CONFIG.splits.at(-1), 12));
    const usableSplits = CONFIG.splits.filter((s) => analyzeBySplit.has(s));
    const { episodes, initiations } = fixEpisodes(
      timeline,
      usableSplits,
      analyzeBySplit,
      endSec,
    );
    subclaim = {
      attempts: subclaimContrast(episodes),
      initiation: initiationContrast(
        timeline,
        usableSplits,
        analyzeBySplit,
        initiations,
      ),
      episodes: episodes.length,
    };
  }

  return {
    repo: repo.name,
    stats: timeline.meta.stats,
    endRev: timeline.meta.endRev,
    headRev: timeline.meta.headRev,
    snapRev: timeline.meta.snapRev,
    cells,
    menuJaccard: median(jaccards),
    subclaim,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const only = [];
  let jsonOut = null;
  const opts = { skipAnalyze: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--repo") only.push(args[++i]);
    else if (args[i] === "--json") jsonOut = args[++i];
    else if (args[i] === "--skip-analyze") opts.skipAnalyze = true;
  }
  if (!existsSync(CLI) && !opts.skipAnalyze) {
    log(`error: ${CLI} not found. Run \`pnpm run build\` first.`);
    process.exit(1);
  }
  const config = JSON.parse(
    await readFile(join(here, "../defect-prediction/repos.json"), "utf8"),
  );
  const repos =
    only.length > 0
      ? config.repos.filter((r) => only.includes(r.name))
      : config.repos;

  const results = [];
  for (const repo of repos) {
    try {
      results.push(await runRepo(repo, opts));
    } catch (error) {
      log(
        `  FAILED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      results.push({ repo: repo.name, failed: true });
    }
  }
  const ok = results.filter((r) => !r.failed);

  // ---- report ----
  const { proxy: pProxy, T: pT, k: pK } = CONFIG.primary;
  const out = [];
  out.push(`# decision-value results (spec ${SPEC})`);
  out.push("");
  out.push("## Diagnostics");
  out.push("");
  out.push(
    "| repository | CUs | bots | sweeps | bumps | invisible | binary | warn | strict% | degenerate | dormant files | dormant mass | born mass | cli~recomputed |",
  );
  out.push(
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :-: | ---: | ---: | ---: | ---: |",
  );
  for (const r of ok) {
    const c = r.cells.find(
      (x) => x.T === pT && x.splitISO === CONFIG.splits.at(-1),
    );
    out.push(
      `| ${r.repo} | ${r.stats.cus} | ${r.stats.bots} | ${r.stats.sweeps} | ${r.stats.bumps ?? 0} | ${r.stats.invisible} | ${r.stats.binarySkipped} | ${r.stats.parseWarnings} | ${fmt((c?.strictShare ?? 0) * 100, 1)} | ${c?.strictDegenerate ? "YES" : "no"} | ${fmt((c?.dormantShare ?? 0) * 100, 0)}% | ${fmt((c?.dormantMassShare ?? 0) * 100, 1)}% | ${fmt((c?.bornMassShare ?? 0) * 100, 1)}% | ${fmt(c?.cliAgreement, 2)} |`,
    );
  }
  out.push("");

  out.push(`## Primary metric: OCap / Dens on ${pProxy}, T=${pT}m, k=${pK}`);
  out.push("");
  out.push(
    "| repository | split | tool ocap | loc | churn | persist | tool dens | loc | churn | persist | tool pctl |",
  );
  out.push(
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  );
  for (const r of ok) {
    for (const c of r.cells.filter((x) => x.T === pT)) {
      const g = (name, field) =>
        c.metrics[name]?.[pK]?.[pProxy]?.[field] ?? null;
      out.push(
        `| ${r.repo} | ${c.splitISO} | ${fmt(g(c.toolName, "ocap"))} | ${fmt(g("loc", "ocap"))} | ${fmt(g("churn", "ocap"))} | ${fmt(g(`persist_${pProxy}`, "ocap"))} | ${fmt(g(c.toolName, "dens"), 1)} | ${fmt(g("loc", "dens"), 1)} | ${fmt(g("churn", "dens"), 1)} | ${fmt(g(`persist_${pProxy}`, "dens"), 1)} | ${fmt(c.percentiles[c.toolName]?.ocap, 2)} |`,
      );
    }
  }
  out.push("");

  const baselineOf = {
    loc: () => "loc",
    churn: () => "churn",
    persistence: (proxy) => `persist_${proxy}`,
    recency: () => "recency",
  };
  out.push("## F1 — tool vs the embarrassing baselines (primary combo)");
  out.push("");
  const f1 = {};
  for (const [label, fn] of Object.entries(baselineOf)) {
    const cmp = compare(ok, { proxy: pProxy, T: pT, k: pK, baselineOf: fn });
    f1[label] = cmp;
    out.push(
      `- vs **${label}**: OCap wins ${cmp.winsOcap}/${cmp.n} (p=${fmt(cmp.pOcap, 3)}), ` +
        `Dens wins ${cmp.winsDens}/${cmp.n} (p=${fmt(cmp.pDens, 3)}), ` +
        `median rel Δocap ${fmt(cmp.medRelOcap, 2)}, Δdens ${fmt(cmp.medRelDens, 2)} → ` +
        `${cmp.win ? "WIN" : "no win"}`,
    );
  }
  const f1Pass = f1.loc.win && f1.churn.win && f1.persistence.win;
  out.push("");
  out.push(
    `**F1 verdict: ${f1Pass ? "PASS — the ranking beats size, churn and persistence" : "FIRED — the ranking does not consistently beat the trivial baselines; the honest recommendation is the winning baseline"}**`,
  );
  out.push("");

  out.push("## F3 — robustness grid (win-vs-all across T × W × k)");
  out.push("");
  out.push("| T | W proxy | k | vs loc | vs churn | vs persist | all |");
  out.push("| --- | --- | --- | :-: | :-: | :-: | :-: |");
  const gridVerdicts = [];
  for (const T of CONFIG.outcomeMonthsList) {
    for (const proxy of ["p3b14", "p3b30", "p3b60"]) {
      for (const k of CONFIG.ks) {
        const wins = {};
        for (const [label, fn] of Object.entries(baselineOf)) {
          if (label === "recency") continue;
          wins[label] = compare(ok, { proxy, T, k, baselineOf: fn }).win;
        }
        const all = wins.loc && wins.churn && wins.persistence;
        gridVerdicts.push(all);
        out.push(
          `| ${T} | ${proxy} | ${k} | ${wins.loc ? "W" : "-"} | ${wins.churn ? "W" : "-"} | ${wins.persistence ? "W" : "-"} | ${all ? "W" : "-"} |`,
        );
      }
    }
  }
  const f3Robust = gridVerdicts.every((v) => v === f1Pass);
  out.push("");
  out.push(
    `**F3 verdict: ${f3Robust ? "robust — every grid cell agrees with the primary verdict" : "NOT ROBUST — the verdict flips somewhere in the grid; no adoption claim (docs/11 §8 F3)"}**`,
  );
  out.push("");

  out.push("## F2 — sub-claim (complexity density → repeated attempts)");
  out.push("");
  const sub = ok.filter((r) => r.subclaim?.attempts?.usable);
  for (const r of ok) {
    const s = r.subclaim;
    if (s === null) continue;
    out.push(
      `- ${r.repo}: fix episodes ${s.attempts.n}, attempts Δ ${fmt(s.attempts.medianDelta, 3)} (${s.attempts.positiveStrata}/${s.attempts.strata} strata +), initiation Δ ${fmt(s.initiation?.medianDelta, 3)}`,
    );
  }
  const subWins = sub.filter((r) => r.subclaim.attempts.medianDelta > 0).length;
  const subP = signTestP(subWins, sub.length);
  out.push("");
  out.push(
    `**F2: attempts-contrast positive in ${subWins}/${sub.length} usable repos (p=${fmt(subP, 3)})**`,
  );
  out.push("");

  out.push("## F4 — menu stability (median adjacent Jaccard @20)");
  out.push("");
  for (const r of ok) out.push(`- ${r.repo}: ${fmt(r.menuJaccard, 2)}`);
  const f4Fail = ok.some(
    (r) => r.menuJaccard !== null && r.menuJaccard < CONFIG.jaccardFloor,
  );
  out.push("");
  out.push(
    `**F4: ${f4Fail ? "at least one repository below the 0.2 floor — volatile menus, re-run cadence guidance required" : "menus stable across quarters"}**`,
  );
  out.push("");

  out.push("## Variants (median OCap on the primary combo, across repos)");
  out.push("");
  for (const name of ["hotspot", ...TOOL_VARIANTS, "recency", "cognitive"]) {
    const meds = [];
    for (const r of ok) {
      const vals = r.cells
        .filter((c) => c.T === pT)
        .map((c) => c.metrics[name]?.[pK]?.[pProxy]?.ocap)
        .filter((v) => v !== null && v !== undefined);
      if (vals.length > 0) meds.push(median(vals));
    }
    out.push(`- ${name}: ${fmt(median(meds))} (n=${meds.length} repos)`);
  }
  out.push("");

  // ---- predictive validity of the decomposed metrics (docs/04 §B-2) ----
  out.push("## Predictive validity — decomposed metrics as rankings");
  out.push("");
  out.push(
    "Menus built from each input-window metric alone, scored against future" +
      " rework (p3b30) and future shotgun-edit mass (p6wide). T=12m, k=20.",
  );
  out.push("");
  const PRED_RANKINGS = [
    "amp",
    "chronic",
    "dependents",
    "transitive",
    "churn",
    "persist_p3b30",
    "persist_p6wide",
  ];
  out.push("| ranking | p3b30 median OCap | p6wide median OCap |");
  out.push("| --- | ---: | ---: |");
  for (const name of PRED_RANKINGS) {
    const med = (proxy) => {
      const meds = [];
      for (const r of ok) {
        const vals = r.cells
          .filter((c) => c.T === pT)
          .map((c) => c.metrics[name]?.[pK]?.[proxy]?.ocap)
          .filter((v) => v !== null && v !== undefined);
        if (vals.length > 0) meds.push(median(vals));
      }
      return median(meds);
    };
    out.push(`| ${name} | ${fmt(med("p3b30"))} | ${fmt(med("p6wide"))} |`);
  }
  out.push("");
  for (const name of ["amp", "chronic", "dependents", "transitive"]) {
    for (const proxy of ["p3b30", "p6wide"]) {
      const vsChurn = compare(ok, {
        proxy,
        T: pT,
        k: pK,
        baselineOf: () => "churn",
        ranking: name,
      });
      const vsPersist = compare(ok, {
        proxy,
        T: pT,
        k: pK,
        baselineOf: (p) => `persist_${p}`,
        ranking: name,
      });
      out.push(
        `- ${name} on ${proxy}: vs churn OCap ${vsChurn.winsOcap}/${vsChurn.n} (p=${fmt(vsChurn.pOcap, 3)}) → ${vsChurn.win ? "WIN" : "no"}; ` +
          `vs persistence OCap ${vsPersist.winsOcap}/${vsPersist.n} (p=${fmt(vsPersist.pOcap, 3)}) → ${vsPersist.win ? "WIN" : "no"}`,
      );
    }
  }

  const reportText = out.join("\n");
  console.log(reportText);
  if (jsonOut !== null) {
    await writeFile(
      resolve(jsonOut),
      `${JSON.stringify({ spec: SPEC, config: CONFIG, results, f1Summary: Object.fromEntries(Object.entries(f1).map(([k2, v]) => [k2, { n: v.n, winsOcap: v.winsOcap, winsDens: v.winsDens, pOcap: v.pOcap, pDens: v.pDens, win: v.win, perRepo: v.perRepo }])), f1Pass, f3Robust }, null, 2)}\n`,
    );
    log(`\nwrote ${resolve(jsonOut)}`);
  }
}

await main();
