#!/usr/bin/env node
/**
 * Pre-registered co-change warning usefulness study
 * (docs/12-rethink.md「事前登録: co-change 警告の有用性研究」— frozen before
 * this script was written; run on the same eight pinned repositories as the
 * decision-value harness).
 *
 *   node benchmarks/decision-value/cochange-fixture.mjs    # golden fixture first
 *   node benchmarks/decision-value/cochange-precision.mjs                # all repos
 *   node benchmarks/decision-value/cochange-precision.mjs --repo vitejs/vite
 *
 * Design, mapped to the frozen registration:
 *   - Firing point: replaying the change-unit stream (the CLI's own unit:
 *     non-merge, non-bot, non-format-only commits, collectGitHistory rules),
 *     a CU that changes exactly one side of a pair that clears the SHIPPED
 *     pipeline end to end — computeFileCoupling defaults (minRevisions 5,
 *     minShared 5, minDegree 0.3, changesets ≤ 50 files, top-500-by-degree
 *     report cut) and selectMissedFileCoChanges defaults (confidence ≥ 0.6,
 *     shared ≥ 5, partner present, per-CU limit 3).
 *   - Primary metric: share of firing points followed within K = 20 CUs by an
 *     edit of the untouched partner BY THE SAME AUTHOR (mailmap email).
 *     The registration allows "same author OR same PR series"; under
 *     squash/rebase merge flows the PR series is not recoverable from parent
 *     links and a same-PR partner edit would land in the same CU (where the
 *     warning cannot fire by definition), so the same-author arm is the whole
 *     implementable test. Stated in the results.
 *   - Control: for each firing point, the nearest CU (in stream order,
 *     without replacement) that changed the same file while the same pair was
 *     cold, did not touch the partner, and had the partner alive; scored with
 *     the identical outcome rule.
 *   - Noise budget: total warnings emitted per replayed CU (a CU ≈ one merged
 *     PR under squash-merge flows; for rebase flows one PR spans several CUs,
 *     so the per-PR rate is at least the per-CU rate — noted in results).
 *
 * Stated approximation: the pair set is recomputed (frozen) every
 * REFRESH_EVERY = 25 CUs over the shipped proper-time window of the last
 * 1000 CUs, not per CU. A pair crossing a threshold mid-freeze fires or
 * stays silent up to 24 CUs late. The registration explicitly allows a
 * coarser (quarterly) freeze as long as it is reported.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { isoToSec, median } from "./lib/common.mjs";
import { extractCoChangeStream } from "./lib/cochange-stream.mjs";
import { precisionOf, replayCoChange } from "./lib/cochange.mjs";

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const CLONES =
  process.env.DOWSING_BENCH_CACHE ?? join(here, "../defect-prediction/.cache");
const CACHE = join(here, "cache");

/** Spec revision for the stream cache. */
const CC_SPEC = "cc1";

/** Frozen study parameters (docs/12-rethink.md pre-registration + shipped defaults). */
const CONFIG = {
  seedISO: "2022-08-01", // window seeding starts here
  replayFromISO: "2024-08-01", // firing points are counted from here
  endISO: "2026-08-01", // same end as the decision-value harness
  K: 20, // pre-registered look-ahead in CUs
  windowCommits: 1000, // shipped proper-time default window
  refreshEvery: 25, // pair-set freeze granularity (stated approximation)
  // shipped thresholds — coupling.ts DEFAULTS and diff.ts selection defaults
  coupling: {
    minRevisions: 5,
    minShared: 5,
    minDegree: 0.3,
    maxChangesetSize: 50,
    limit: 500,
  },
  select: { minConfidence: 0.6, minShared: 5, limit: 3 },
  // pass rules, verbatim from the registration
  pass: { precisionFloor: 0.4, controlMultiple: 2 },
  noiseBudgetPerCU: 0.1, // ≤ 1 warning per 10 merged PRs
};

const log = (msg) => process.stderr.write(`${msg}\n`);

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

async function streamFor(repo, clone) {
  const cachePath = join(
    CACHE,
    `${repo.name.replace("/", "__")}.cochange.json`,
  );
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
    cwd: clone,
  });
  const headRev = stdout.trim();
  if (existsSync(cachePath)) {
    const cached = JSON.parse(await readFile(cachePath, "utf8"));
    if (
      cached.spec === CC_SPEC &&
      cached.stream.meta.headRev === headRev &&
      cached.stream.meta.seedISO === CONFIG.seedISO &&
      cached.stream.meta.endISO === CONFIG.endISO
    ) {
      log("  stream: cache hit");
      return cached.stream;
    }
  }
  const t0 = Date.now();
  const stream = await extractCoChangeStream(clone, {
    seedISO: CONFIG.seedISO,
    endISO: CONFIG.endISO,
    log,
  });
  log(
    `  stream: ${stream.cus.length} CUs (${stream.meta.stats.bots} bots, ` +
      `${stream.meta.stats.formatOnly} format-only excluded) in ${Math.round((Date.now() - t0) / 1000)}s`,
  );
  await mkdir(CACHE, { recursive: true });
  await writeFile(cachePath, JSON.stringify({ spec: CC_SPEC, stream }));
  return stream;
}

function runRepoReplay(stream) {
  const t0 = Date.now();
  const result = replayCoChange(stream.cus, {
    replayFromSec: isoToSec(CONFIG.replayFromISO),
    K: CONFIG.K,
    windowCommits: CONFIG.windowCommits,
    refreshEvery: CONFIG.refreshEvery,
    coupling: CONFIG.coupling,
    select: CONFIG.select,
    aliveAtStart: new Set(stream.aliveAtStart),
  });
  log(`  replay: done in ${Math.round((Date.now() - t0) / 1000)}s`);
  return result;
}

function fmt(v, d = 3) {
  return v === null || v === undefined || Number.isNaN(v)
    ? "  -  "
    : v.toFixed(d);
}

async function main() {
  const args = process.argv.slice(2);
  const only = [];
  let jsonOut = join(here, "cochange-precision-results.json");
  // The registration allows ONE retroactive threshold raise if the noise
  // budget is blown; these flags run that re-measurement and label the
  // output as adjusted so it can never be mistaken for the primary run.
  let adjusted = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--repo") only.push(args[++i]);
    else if (args[i] === "--json") jsonOut = args[++i];
    else if (args[i] === "--min-confidence") {
      CONFIG.select.minConfidence = Number(args[++i]);
      adjusted = true;
    } else if (args[i] === "--min-shared") {
      CONFIG.select.minShared = Number(args[++i]);
      adjusted = true;
    }
  }
  if (adjusted && jsonOut === join(here, "cochange-precision-results.json")) {
    jsonOut = join(here, "cochange-precision-results.adjusted.json");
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
    log(`\n=== ${repo.name}`);
    try {
      const clone = await ensureClone(repo);
      const stream = await streamFor(repo, clone);
      const replay = runRepoReplay(stream);
      const p = precisionOf(replay);
      results.push({
        repo: repo.name,
        headRev: stream.meta.headRev,
        stats: stream.meta.stats,
        replay: replay.replay,
        noise: replay.noise,
        ...p,
        exampleEvents: replay.events
          .filter((e) => e.complete)
          .slice(0, 5)
          .map((e) => ({
            sha: e.sha,
            changed: e.changed,
            untouched: e.untouched,
            confidence: Number(e.confidence.toFixed(3)),
            shared: e.shared,
            corrective: e.corrective,
          })),
      });
    } catch (error) {
      log(
        `  FAILED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      results.push({ repo: repo.name, failed: true });
    }
  }
  const ok = results.filter((r) => !r.failed);

  // ---- report ----
  const out = [];
  out.push(
    `# co-change precision study (spec ${CC_SPEC}${adjusted ? ", ADJUSTED thresholds" : ""})`,
  );
  out.push("");
  out.push(
    `Replay ${CONFIG.replayFromISO}..${CONFIG.endISO}, window ${CONFIG.windowCommits} CUs, ` +
      `pair set frozen every ${CONFIG.refreshEvery} CUs, K=${CONFIG.K}, ` +
      `selection confidence ≥ ${CONFIG.select.minConfidence}, shared ≥ ${CONFIG.select.minShared}.`,
  );
  out.push("");
  out.push(
    "| repository | CUs replayed | events | complete | precision | controls | control prec | ratio | warnings/CU | CU share w/ warning |",
  );
  out.push(
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  );
  for (const r of ok) {
    const ratio =
      r.precision === null ||
      r.controlPrecision === null ||
      r.controlPrecision === 0
        ? null
        : r.precision / r.controlPrecision;
    out.push(
      `| ${r.repo} | ${r.noise.replayedCUs} | ${r.events} | ${r.completeEvents} | ${fmt(r.precision)} | ${r.controls} | ${fmt(r.controlPrecision)} | ${fmt(ratio, 2)} | ${fmt(r.noise.warningsPerCU)} | ${fmt(r.noise.cuShareWithWarning)} |`,
    );
  }
  out.push("");

  const precisions = ok.map((r) => r.precision).filter((v) => v !== null);
  const controls = ok.map((r) => r.controlPrecision).filter((v) => v !== null);
  const noises = ok.map((r) => r.noise.warningsPerCU).filter((v) => v !== null);
  const medPrecision = median(precisions);
  const medControl = median(controls);
  const medNoise = median(noises);
  const maxNoise = noises.length === 0 ? null : Math.max(...noises);

  out.push("## Verdict against the pre-registration");
  out.push("");
  out.push(
    `- repositories with events: n=${precisions.length} (registration expects 8)`,
  );
  out.push(
    `- median precision ${fmt(medPrecision)}, median control ${fmt(medControl)}, ` +
      `ratio ${fmt(medControl === null || medControl === 0 || medPrecision === null ? null : medPrecision / medControl, 2)}`,
  );
  const passAbs =
    medPrecision !== null && medPrecision >= CONFIG.pass.precisionFloor;
  const passRel =
    medPrecision !== null &&
    medControl !== null &&
    medPrecision >= CONFIG.pass.controlMultiple * medControl;
  out.push(
    `- **primary: ${passAbs && passRel ? "PASS" : "FAIL"}** — needs median ≥ ${CONFIG.pass.precisionFloor} ` +
      `(got ${fmt(medPrecision)}: ${passAbs ? "yes" : "no"}) AND ≥ ${CONFIG.pass.controlMultiple}× control ` +
      `(${passRel ? "yes" : "no"})`,
  );
  const noiseOk = medNoise !== null && medNoise <= CONFIG.noiseBudgetPerCU;
  out.push(
    `- **noise budget: ${noiseOk ? "PASS" : "FAIL"}** — median warnings/CU ${fmt(medNoise)} ` +
      `(budget ≤ ${CONFIG.noiseBudgetPerCU}), max ${fmt(maxNoise)}`,
  );
  out.push("");
  out.push(
    "Per the registration: on FAIL the warning is demoted to default-off and " +
      "these numbers go on the validation page either way.",
  );

  const reportText = out.join("\n");
  console.log(reportText);
  if (jsonOut !== null) {
    await writeFile(
      resolve(jsonOut),
      `${JSON.stringify(
        {
          spec: CC_SPEC,
          config: CONFIG,
          generatedAt: new Date().toISOString(),
          results,
          summary: {
            n: precisions.length,
            medianPrecision: medPrecision,
            medianControlPrecision: medControl,
            medianWarningsPerCU: medNoise,
            maxWarningsPerCU: maxNoise,
            primaryPass: passAbs && passRel,
            noisePass: noiseOk,
          },
        },
        null,
        2,
      )}\n`,
    );
    log(`\nwrote ${resolve(jsonOut)}`);
  }
}

await main();
