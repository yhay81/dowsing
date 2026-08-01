#!/usr/bin/env node
/**
 * Golden fixture (docs/11 §12.1) — the executable spec.
 *
 * Builds a synthetic repository with planted facts, runs the real Stage 1 +
 * Stage 2 code over it, and asserts hand-computed expectations. Every number
 * below was derived on paper from the definitions in docs/11; if a definition
 * changes, this file must be re-derived, not patched until green.
 *
 * Planted facts:
 *   - rename chain with edit (util.ts -> lib2/util.ts)         §2.3
 *   - bot commit (renovate)                                    §2.2
 *   - bracket-less machine account (storybook-bot style)       §2.2
 *   - value-only bump CUs, bot-run and human-run               §2.2
 *   - format-only commit (reindent, invisible under -w)        §2.2
 *   - sweep commit (touches 100% of files)                     §2.2
 *   - bystander fix credit split 5/6 vs 1/6                    §3.2
 *   - rework deaths at ages 10 d / 30 d / 37 d / 90 d          §3.3
 *   - newborn-file death exclusion                             §3.3
 *   - revert crediting the reverted commit's files             §3.4
 *   - born-after-split file (unreachable mass)                 §4.3
 *   - excluded-birth lines never counted as rework             §3.3
 *
 * Run: node benchmarks/decision-value/fixture.mjs
 */
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { extractTimeline, pathAt } from "./lib/timeline.mjs";
import {
  buildCell,
  fixEpisodes,
  jaccard,
  menuMetrics,
  menuOf,
  nullBand,
  subclaimContrast,
} from "./lib/evaluate.mjs";
import { isoToSec, median, rankNormalize, signTestP } from "./lib/common.mjs";

const execFileAsync = promisify(execFile);

const BASE = Date.parse("2025-01-01T12:00:00Z") / 1000;
const DAY = 86400;
const t = (day) => BASE + day * DAY;
const isoAt = (day) => new Date(t(day) * 1000).toISOString();

const SPLIT = "2025-04-11"; // day 100 at 00:00
const START = "2025-01-11"; // day 10 at 00:00
const END = "2026-02-05"; // day 400

let repo;
async function git(...args) {
  return (await execFileAsync("git", args, { cwd: repo })).stdout;
}
async function commit(day, message, opts = {}) {
  const env = {
    ...process.env,
    GIT_AUTHOR_DATE: isoAt(day),
    GIT_COMMITTER_DATE: isoAt(day),
    GIT_AUTHOR_NAME: opts.name ?? "Dev One",
    GIT_AUTHOR_EMAIL: opts.email ?? "dev@example.com",
    GIT_COMMITTER_NAME: opts.name ?? "Dev One",
    GIT_COMMITTER_EMAIL: opts.email ?? "dev@example.com",
  };
  await execFileAsync("git", ["add", "-A"], { cwd: repo });
  const args = ["commit", "-q", "--no-gpg-sign", "-m", message];
  if (opts.body !== undefined) args.push("-m", opts.body);
  await execFileAsync("git", args, { cwd: repo, env });
  return (await git("rev-parse", "HEAD")).trim();
}
const write = (path, lines) =>
  writeFile(join(repo, path), lines.map((l) => `${l}\n`).join(""));

// ---------------------------------------------------------------------------
const failures = [];
let checks = 0;
function eq(actual, expected, label) {
  checks++;
  const ok =
    typeof expected === "number" && Number.isFinite(expected)
      ? Math.abs(actual - expected) < 1e-9
      : actual === expected;
  if (!ok)
    failures.push(
      `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
}

async function main() {
  repo = await mkdtemp(join(tmpdir(), "dv-fixture-"));
  await execFileAsync("git", ["init", "-q", "-b", "main", repo]);

  // C0 (pre-window snapshot base)
  await write("a.ts", ["a1", "a2", "a3", "", "a5", "a6", "a7", "a8"]);
  await write(
    "big.ts",
    Array.from({ length: 50 }, (_, i) => `b${i + 1}`),
  );
  await write("util.ts", ["u1", "u2", "u3", "u4", "u5", "u6"]);
  await write("version.ts", ["export const version = '1.0.0';"]);
  await write("gen.generated.ts", ["g1", "g2", "g3", "g4", "g5"]);
  await write("README.md", ["hello"]);
  await commit(0, "chore: initial import");

  // C1 — input-window edit: modify one line, append two (multi-hunk).
  await write("a.ts", [
    "a1",
    "a2x",
    "a3",
    "",
    "a5",
    "a6",
    "a7",
    "a8",
    "n1",
    "n2",
  ]);
  await commit(20, "feat: expand a");

  // C2 — bot commit; its line must carry the excluded-birth flag.
  await write("a.ts", [
    "a1",
    "a2x",
    "a3",
    "",
    "a5",
    "a6",
    "a7",
    "a8",
    "n1",
    "n2",
    "bot1",
  ]);
  await commit(30, "chore(deps): update deps", {
    name: "renovate[bot]",
    email: "renovate[bot]@users.noreply.github.com",
  });

  // C3 — rename with edit (similarity 5/6 > 50%).
  await mkdir(join(repo, "lib2"), { recursive: true });
  await execFileAsync("git", ["mv", "util.ts", "lib2/util.ts"], { cwd: repo });
  await write("lib2/util.ts", ["u1", "u2x", "u3", "u4", "u5", "u6"]);
  await commit(40, "refactor: move util");

  // C4 — format-only (reindent): invisible under -w.
  await write(
    "big.ts",
    Array.from({ length: 50 }, (_, i) => `  b${i + 1}`),
  );
  await commit(50, "style: reindent big");

  // C4b — value-only bump by a bracket-less machine account (the storybook
  // contaminant, docs/11 addendum): excluded twice over (bot AND bump).
  await write("version.ts", ["export const version = '1.0.1';"]);
  await commit(60, 'Bump version from "1.0.0" to "1.0.1" [skip ci]', {
    name: "storybook-bot",
    email: "32066757+storybook-bot@users.noreply.github.com",
  });

  // C4c — the same bump run by a human: only the content rule catches it.
  await write("version.ts", ["export const version = '1.0.2';"]);
  await commit(70, "release 1.0.2");

  // ---- split 2025-04-11 (day 100) ----

  // C5 — strict fix with a bystander file. Deaths at age 90 d (no bucket);
  // deletes the bot line (excluded birth, never rework).
  await write("a.ts", [
    "a1",
    "a3",
    "",
    "a5",
    "a6",
    "a7",
    "a8",
    "n2",
    "f1",
    "f2",
  ]);
  await write("lib2/util.ts", ["u1", "u2x", "u3", "u4", "u5", "u6", "u7"]);
  const c5 = await commit(110, "fix(core): handle crash");

  // C6 — follow-up fix killing a 10-day-old line (d14/d30/d60).
  await write("a.ts", [
    "a1",
    "a3",
    "",
    "a5",
    "a6",
    "a7",
    "a8",
    "n2",
    "g1",
    "f2",
  ]);
  await commit(120, "fix: follow-up");

  // C7 — loose-only fix (no conventional prefix).
  await write("big.ts", [
    "  b1x",
    ...Array.from({ length: 49 }, (_, i) => `  b${i + 2}`),
  ]);
  await commit(125, "Fix typo in comment");

  // C8 — sweep: touches 3/3 tracked files -> excluded.
  await write("a.ts", [
    "a1",
    "a3",
    "",
    "a5",
    "a6",
    "a7",
    "a8",
    "n2",
    "g1",
    "f2",
    "s",
  ]);
  await write("big.ts", [
    "  b1x",
    ...Array.from({ length: 49 }, (_, i) => `  b${i + 2}`),
    "s",
  ]);
  await write("lib2/util.ts", ["u1", "u2x", "u3", "u4", "u5", "u6", "u7", "s"]);
  await commit(130, "chore: license headers");

  // C9 — revert of C5; kills a 30-day-old line (d30/d60, not d14).
  await write("a.ts", [
    "a1",
    "a3",
    "",
    "a5",
    "a6",
    "a7",
    "a8",
    "n2",
    "g1",
    "s",
  ]);
  await commit(140, 'Revert "fix(core): handle crash"', {
    body: `This reverts commit ${c5}.`,
  });

  // C10..C12 — born-after-split file with a newborn death and a 37-day death.
  await write("b.ts", ["x1", "x2", "x3", "x4", "x5"]);
  await commit(150, "feat: add b");
  await write("b.ts", ["x1", "x2a", "x3", "x4", "x5"]);
  await commit(153, "feat: tweak b");
  await write("b.ts", ["x1", "x2b", "x3", "x4", "x5"]);
  await commit(190, "feat: rework b");

  // ---- extract ----
  const tl = await extractTimeline(repo, {
    startISO: START,
    endISO: END,
    splitISOs: [SPLIT],
  });

  const cuAt = (day) => tl.cus.find((c) => c.t === t(day));

  eq(tl.cus.length, 14, "14 CUs in range");
  eq(tl.meta.stats.bots, 2, "renovate + bracket-less storybook-bot");
  eq(tl.meta.stats.sweeps, 1, "one sweep CU");
  eq(tl.meta.stats.bumps, 1, "human bump counted; bot bump counted under bots");
  eq(tl.meta.stats.parseWarnings, 0, "no parse warnings");
  eq(tl.meta.stats.invisible, 1, "format-only CU is invisible");

  // Identity across the rename.
  const util = tl.files.find((f) => f.pathHistory[0].path === "util.ts");
  eq(util !== undefined, true, "util identity exists");
  eq(pathAt(util, isoToSec(SPLIT)), "lib2/util.ts", "util path at split");
  eq(util.birthT, null, "util is ancient");

  const c4 = cuAt(50);
  eq(c4.files.length, 0, "reindent has no visible files");
  const c2 = cuAt(30);
  eq(c2.bot, true, "renovate flagged as bot");
  const c4b = cuAt(60);
  eq(c4b.bot, true, "bracket-less storybook-bot flagged as bot");
  eq(c4b.bump, true, "bot bump also detected by content");
  const c4c = cuAt(70);
  eq(c4c.bot, false, "human bump author is not a bot");
  eq(c4c.bump, true, "human bump detected by content alone");
  eq(cuAt(125).bump, false, "b1 -> b1x rewrite is not value-only");
  const c8 = cuAt(130);
  eq(c8.sweep, true, "license-header CU flagged as sweep");
  const c9 = cuAt(140);
  eq(c9.revert, true, "revert flagged");
  eq(c9.fixLoose, false, "revert is not a loose fix");
  eq(tl.revertTargets[c9.sha], c5, "revert target resolved");

  // Snapshot at split.
  const snap = tl.snapshots[SPLIT];
  const byPath = new Map(
    Object.entries(snap).map(([id, [p, lines, nb]]) => [
      p,
      { id: Number(id), lines, nb },
    ]),
  );
  eq(byPath.size, 4, "4 files in split snapshot");
  eq(byPath.get("a.ts").lines, 11, "a.ts lines at split");
  eq(byPath.get("a.ts").nb, 10, "a.ts non-blank at split");
  eq(byPath.get("big.ts").lines, 50, "big.ts lines at split");
  eq(byPath.get("lib2/util.ts").lines, 6, "util lines at split");
  eq(byPath.get("version.ts").lines, 1, "version.ts lines at split");
  eq(byPath.has("gen.generated.ts"), false, "generated file never tracked");

  // ---- cell ----
  const cell = buildCell(tl, SPLIT, { outcomeMonths: 12 });
  const aId = byPath.get("a.ts").id;
  const bigId = byPath.get("big.ts").id;
  const utilId = byPath.get("lib2/util.ts").id;
  const versionId = byPath.get("version.ts").id;
  const m = (id) => cell.outcome.mass.get(id) ?? {};

  eq(m(aId).p1, 3, "P1(a) = C5+C6+C9");
  eq(m(bigId).p1, 1, "P1(big) = C7");
  eq(m(utilId).p1, 1, "P1(util) = C5");
  eq(m(aId).p2s, 5 / 6 + 1, "P2 strict credit on a");
  eq(m(utilId).p2s, 1 / 6, "P2 strict bystander credit on util");
  eq(m(bigId).p2s ?? 0, 0, "no strict credit on big");
  eq(m(bigId).p2l, 1, "loose fix credit on big");
  eq(m(aId).p3b14, 1, "a: one death at 10 d");
  eq(m(aId).p3b30, 2, "a: deaths at 10 d and 30 d");
  eq(m(aId).p3b60, 2, "a: no death between 30 and 60 d");
  eq(m(aId).p3a, 1, "a: one within-episode return");
  eq(m(aId).p4, 5 / 6, "revert credit on a");
  eq(m(utilId).p4, 1 / 6, "revert credit on util");
  eq(m(aId).p6wide, 1, "p6wide(a): C5 dragged one other file");
  eq(m(utilId).p6wide, 1, "p6wide(util): dragged along by C5");
  eq(m(bigId).p6wide ?? 0, 0, "p6wide(big): solo edits drag nothing");
  eq(cell.rankings.amp.get(aId) ?? 0, 0, "amp floor: under 3 touches scores 0");
  eq(cell.rankings.chronic.get(aId), 1, "chronic: one occupied input decile");

  const b = tl.files.find((f) => f.pathHistory[0].path === "b.ts");
  eq(m(b.id).p3b30 ?? 0, 0, "newborn death excluded; 37 d death not in W30");
  eq(m(b.id).p3b60, 1, "37 d death lands in W60");
  eq(m(b.id).p3a, 1, "b episode return");

  eq(cell.classes.reachable.p1, 5, "reachable P1 mass");
  eq(cell.classes.born.p1, 3, "born (unreachable) P1 mass");
  eq(cell.classes.filtered.p1, 0, "no filtered P1 mass");
  eq(cell.classes.reachable.p3b30, 2, "reachable rework mass");
  eq(cell.classes.born.p3b30, 0, "no born rework in W30");

  // Input-window masses and churn (persistence must be all-zero here).
  eq(cell.input.mass.get(aId)?.p3b30 ?? 0, 0, "no input-window rework");
  eq(cell.churn.w12.get(aId), 1, "churn12(a): C1 only (bot excluded)");
  eq(cell.churn.w12.get(utilId), 1, "churn12(util): rename edit");
  eq(cell.churn.w12.get(bigId) ?? 0, 0, "churn12(big): format-only invisible");
  // The storybook decontamination, in miniature: two in-window bumps leave
  // the churn baseline, the persistence baseline, and rework all at zero.
  eq(cell.churn.w12.get(versionId) ?? 0, 0, "churn12(version): bumps excluded");
  eq(
    cell.input.mass.get(versionId)?.p1 ?? 0,
    0,
    "persistence sees no bump churn",
  );
  eq(
    cell.input.mass.get(versionId)?.p3b30 ?? 0,
    0,
    "bump line rewrites are never rework",
  );
  eq(cell.outcome.coverage.cus, 7, "outcome CUs excl. sweep");
  eq(cell.outcome.coverage.strict, 2, "strict fixes in outcome");
  eq(cell.outcome.coverage.loose, 3, "loose fixes in outcome");

  // Rankings and menus. Population is 4 files, so rank(v) = below/(n-1):
  // churn [1,0,1,0] -> rank(1) = 2/3; loc [11,50,6,1] -> rank(11) = 2/3,
  // rank(6) = 1/3.
  const hs = cell.rankings.hotspot;
  eq(hs.get(aId), (2 / 3) * (2 / 3), "hotspot(a) = 2/3 x 2/3");
  eq(hs.get(bigId), 0, "hotspot(big): zero-cut");
  eq(hs.get(utilId), (2 / 3) * (1 / 3), "hotspot(util) = 2/3 x 1/3");
  eq(hs.get(versionId), 0, "hotspot(version): zero-cut, bumps excluded");
  const menu = menuOf(cell, hs, 20);
  eq(menu.length, 4, "menu covers population");
  eq(menu[0], aId, "a ranks first");
  eq(menu[1], utilId, "util second");
  eq(menu[2], bigId, "zero tie broken by path (big < version)");
  eq(menu[3], versionId, "version last");

  const top1 = menuOf(cell, hs, 1);
  const mm = menuMetrics(cell, top1, "p3b30");
  eq(mm.cap, 1, "top-1 captures all rework");
  eq(mm.ocap, 1, "top-1 oracle-normalised capture");
  const locTop1 = menuOf(cell, cell.rankings.loc, 1);
  eq(locTop1[0], bigId, "LoC ranks the dormant monster first");
  eq(menuMetrics(cell, locTop1, "p3b30").ocap, 0, "LoC top-1 captures nothing");

  const full = menuMetrics(cell, menu, "p3b30");
  eq(full.dens, 2 / 0.068, "density over 68 recommended lines");
  eq(full.best3, 1, "best3");
  eq(full.mean3, (3 * 2) / 4 / 2, "mean3 (k=4)");

  // Null band determinism.
  const nb1 = nullBand(cell, "p3b30", 1, "fixture|cell", 200);
  const nb2 = nullBand(cell, "p3b30", 1, "fixture|cell", 200);
  eq(nb1.pctlOCap(1), nb2.pctlOCap(1), "null band deterministic");

  // Pure-function spot checks.
  const rk = rankNormalize([0, 1, 1]);
  eq(rk(0), 0, "rankNormalize low");
  eq(rk(1), 0.5, "rankNormalize tie");
  eq(signTestP(7, 8), 9 / 256, "sign test 7/8");
  eq(signTestP(8, 8), 1 / 256, "sign test 8/8");
  eq(jaccard([1, 2, 3], [2, 3, 4]), 0.5, "jaccard");
  eq(median([1, 2, 3, 4]), 2.5, "median");

  // Sub-claim mechanics with synthetic predictors.
  const analyzeBySplit = new Map([
    [
      SPLIT,
      {
        byPath: new Map([
          ["a.ts", { loc: 11, churn: 1, cognitive: 22 }],
          ["big.ts", { loc: 50, churn: 0, cognitive: 5 }],
          ["lib2/util.ts", { loc: 6, churn: 1, cognitive: 3 }],
        ]),
      },
    ],
  ]);
  const { episodes } = fixEpisodes(tl, [SPLIT], analyzeBySplit, isoToSec(END));
  eq(episodes.length, 4, "four scorable episodes (b.ts has no snapshot)");
  const aFix = episodes.find((e) => e.fix && e.attempts === 2);
  eq(aFix !== undefined, true, "a has a 2-attempt fix episode");
  eq(aFix.cxDensity, 2, "cx density of a");
  const contrast = subclaimContrast(episodes);
  eq(contrast.usable, false, "contrast refuses tiny samples");

  await rm(repo, { recursive: true, force: true });

  if (failures.length > 0) {
    console.error(`FIXTURE FAILED (${failures.length}/${checks}):`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`fixture: all ${checks} checks passed`);
}

await main();
