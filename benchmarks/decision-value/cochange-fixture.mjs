#!/usr/bin/env node
/**
 * Golden fixture for the co-change precision study — the executable spec,
 * same discipline as fixture.mjs: a synthetic repository with planted facts,
 * run through the real extraction + replay code, asserted against
 * hand-derived numbers. No study result is trustworthy while this is red.
 *
 * Planted facts (hand-derived expectations in comments below):
 *   - a hot pair firing on a one-sided edit, corrected by the same author
 *   - the reverse direction firing and NOT corrected
 *   - a deleted partner never firing (shipped presentPaths rule)
 *   - bot and format-only commits excluded from the stream entirely
 *   - a >50-file changeset acting as a replay unit but not as window evidence
 *     (asserted through an exact confidence of 1.0 on the next firing)
 *   - rename alias resolution (b.ts -> lib/b.ts) across the whole stream
 *   - nearest-cold-commit control matching, and unmatchable events
 *   - pure-function checks: coupling arithmetic, selection ordering, the
 *     directional confidence, presentPaths, the report's limit cut, and the
 *     pair-set freeze staleness of the replay approximation
 *
 * Run: node benchmarks/decision-value/cochange-fixture.mjs
 */
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { extractCoChangeStream } from "./lib/cochange-stream.mjs";
import {
  computeCouplingPairs,
  precisionOf,
  replayCoChange,
  selectMissedCoChanges,
} from "./lib/cochange.mjs";

const execFileAsync = promisify(execFile);

const BASE = Date.parse("2025-01-01T12:00:00Z") / 1000;
const DAY = 86400;
const t = (day) => BASE + day * DAY;
const isoAt = (day) => new Date(t(day) * 1000).toISOString();

const SEED = "2024-12-01"; // before every commit -> empty aliveAtStart
const END = "2026-06-01"; // after every commit
const REPLAY_FROM_DAY = 100;

let repo;
async function commit(day, message, opts = {}) {
  const env = {
    ...process.env,
    GIT_AUTHOR_DATE: isoAt(day),
    GIT_COMMITTER_DATE: isoAt(day),
    GIT_AUTHOR_NAME: opts.name ?? "Dev One",
    GIT_AUTHOR_EMAIL: opts.email ?? "dev1@example.com",
    GIT_COMMITTER_NAME: opts.name ?? "Dev One",
    GIT_COMMITTER_EMAIL: opts.email ?? "dev1@example.com",
  };
  await execFileAsync("git", ["add", "-A"], { cwd: repo });
  await execFileAsync("git", ["commit", "-q", "--no-gpg-sign", "-m", message], {
    cwd: repo,
    env,
  });
}
const write = (path, lines) =>
  writeFile(join(repo, path), lines.map((l) => `${l}\n`).join(""));

const DEV1 = { name: "Dev One", email: "dev1@example.com" };
const DEV2 = { name: "Dev Two", email: "dev2@example.com" };
const DEV3 = { name: "Dev Three", email: "dev3@example.com" };
const DEV4 = { name: "Dev Four", email: "dev4@example.com" };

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

// --------------------------------------------------------------------------
// Pure-function checks (no git needed)
// --------------------------------------------------------------------------
function pureChecks() {
  // Coupling arithmetic: five p+q co-changes, one solo p, one q+r.
  const cp = computeCouplingPairs([
    ["p", "q"],
    ["p", "q"],
    ["p", "q"],
    ["p", "q"],
    ["p", "q"],
    ["p"],
    ["q", "r"],
  ]);
  eq(cp.pairs.length, 1, "coupling: only (p,q) qualifies");
  eq(cp.totalPairs, 1, "coupling: totalPairs");
  const pq = cp.pairs[0];
  eq(pq.shared, 5, "coupling: shared(p,q)");
  eq(pq.revisionsA, 6, "coupling: revP counts the solo commit");
  eq(pq.revisionsB, 6, "coupling: revQ counts the q+r commit");
  eq(pq.degree, 10 / 12, "coupling: degree 2*5/(6+6)");
  eq(pq.confidenceAtoB, 5 / 6, "coupling: conf p->q");

  // A 51-element changeset must be skipped entirely (window evidence).
  const big = Array.from({ length: 51 }, (_, i) => `z${i}.ts`);
  const cp2 = computeCouplingPairs([
    ["p", "q"],
    ["p", "q"],
    ["p", "q"],
    ["p", "q"],
    ["p", "q"],
    big.concat(["p"]),
  ]);
  eq(cp2.excludedLargeChangesets, 1, "coupling: large changeset skipped");
  eq(cp2.pairs[0].revisionsA, 5, "coupling: large changeset adds no revision");

  // The report's limit cut: only the top pair by degree survives limit 1.
  const cp3 = computeCouplingPairs(
    [
      ["p", "q"],
      ["p", "q"],
      ["p", "q"],
      ["p", "q"],
      ["p", "q"],
      ["p", "s"],
      ["p", "s"],
      ["p", "s"],
      ["p", "s"],
      ["p", "s"],
    ],
    { limit: 1 },
  );
  eq(cp3.totalPairs, 2, "limit cut: two pairs qualify");
  eq(cp3.pairs.length, 1, "limit cut: one survives");
  eq(cp3.pairs[0].b, "q", "limit cut: degree/shared tie broken by path");

  // Selection ordering: confidence desc, then shared desc, slice to 3.
  const pairs = [
    {
      a: "a",
      b: "z",
      shared: 6,
      revisionsA: 6,
      revisionsB: 10,
      degree: 0.75,
      confidenceAtoB: 1.0,
      confidenceBtoA: 0.6,
    },
    {
      a: "a",
      b: "y",
      shared: 8,
      revisionsA: 10,
      revisionsB: 10,
      degree: 0.8,
      confidenceAtoB: 0.8,
      confidenceBtoA: 0.8,
    },
    {
      a: "a",
      b: "x",
      shared: 9,
      revisionsA: 10,
      revisionsB: 12,
      degree: 0.818,
      confidenceAtoB: 0.9,
      confidenceBtoA: 0.75,
    },
    {
      a: "a",
      b: "w",
      shared: 5,
      revisionsA: 5,
      revisionsB: 9,
      degree: 0.71,
      confidenceAtoB: 1.0,
      confidenceBtoA: 5 / 9,
    },
  ];
  const sel = selectMissedCoChanges(pairs, new Set(["a"]));
  eq(sel.length, 4, "selection: four candidates before the limit");
  eq(sel[0].untouched, "z", "selection: conf 1.0 shared 6 first");
  eq(sel[1].untouched, "w", "selection: conf 1.0 shared 5 second");
  eq(sel[2].untouched, "x", "selection: conf 0.9 third");
  eq(sel[3].untouched, "y", "selection: conf 0.8 cut by the shipped limit 3");

  // Directional confidence: below 0.6 one way, 1.0 the other.
  const dir = [
    {
      a: "m",
      b: "n",
      shared: 5,
      revisionsA: 10,
      revisionsB: 5,
      degree: (2 * 5) / 15,
      confidenceAtoB: 0.5,
      confidenceBtoA: 1.0,
    },
  ];
  eq(
    selectMissedCoChanges(dir, new Set(["m"])).length,
    0,
    "direction: m->n 0.5 stays silent",
  );
  const nFires = selectMissedCoChanges(dir, new Set(["n"]));
  eq(nFires.length, 1, "direction: n->m fires");
  eq(nFires[0].confidence, 1.0, "direction: n->m confidence");
  eq(
    nFires[0].revisionsChanged,
    5,
    "direction: denominator is the changed side",
  );

  // presentPaths: absent partners drop out before the limit.
  const present = selectMissedCoChanges(pairs, new Set(["a"]), {
    presentPaths: new Set(["a", "x", "w"]),
  });
  eq(present.length, 2, "presentPaths: z and y dropped");
  eq(present[0].untouched, "w", "presentPaths: w first (conf 1.0)");
  eq(present[1].untouched, "x", "presentPaths: x second");

  // Freeze staleness: the same stream fires with refreshEvery 1 and stays
  // silent when the pair set was frozen before the pair got hot.
  const cu = (i, files) => ({
    h: `s${i}`,
    t: 1000 + i,
    a: "d@x",
    files,
    adds: [],
    dels: [],
  });
  const stream = [
    cu(0, ["p", "q"]),
    cu(1, ["p", "q"]),
    cu(2, ["p", "q"]),
    cu(3, ["p", "q"]),
    cu(4, ["p", "q"]),
    cu(5, ["p", "q"]),
    cu(6, ["r"]),
    cu(7, ["r"]),
    cu(8, ["r"]),
    cu(9, ["r"]),
    cu(10, ["p"]),
  ];
  const alive = new Set(["p", "q", "r"]);
  const fresh = replayCoChange(stream, {
    replayFromSec: 1002,
    K: 20,
    windowCommits: 1000,
    refreshEvery: 1,
    aliveAtStart: alive,
  });
  eq(fresh.events.length, 1, "staleness: fresh pair set fires at CU 10");
  eq(fresh.events[0].confidence, 1.0, "staleness: conf 6/6");
  const stale = replayCoChange(stream, {
    replayFromSec: 1002,
    K: 20,
    windowCommits: 1000,
    refreshEvery: 1000,
    aliveAtStart: alive,
  });
  eq(stale.events.length, 0, "staleness: set frozen at CU 2 never fires");
}

// --------------------------------------------------------------------------
// Git fixture
// --------------------------------------------------------------------------
async function gitFixture() {
  repo = await mkdtemp(join(tmpdir(), "cc-fixture-"));
  await execFileAsync("git", ["init", "-q", "-b", "main", repo]);
  await mkdir(join(repo, "lib"), { recursive: true });

  const aLines = ["a0"];
  const bLines = ["b0"];
  const cLines = ["c0"];
  const xLines = ["x0"];
  const dLines = ["d0"];
  const eLines = ["e0"];
  const fillers = Array.from(
    { length: 45 },
    (_, i) => `f${String(i).padStart(2, "0")}.ts`,
  );

  // C0 (idx 0, day 0): 52 files -> a large changeset, skipped as coupling
  // evidence but its A-events seed the alive set.
  await write("a.ts", aLines);
  await write("b.ts", bLines);
  await write("c.ts", cLines);
  await write("x.ts", xLines);
  await write("d.ts", dLines);
  await write("e.ts", eLines);
  for (const f of fillers) await write(f, ["f"]);
  await write("g1.ts", ["g"]);
  await commit(0, "chore: initial import", DEV1);

  // C1..C6 (idx 1..6, days 1..6): a.ts + b.ts co-change six times.
  for (let k = 1; k <= 6; k += 1) {
    aLines.push(`a${k}`);
    bLines.push(`b${k}`);
    await write("a.ts", aLines);
    await write("b.ts", bLines);
    await commit(k, `feat: ab ${k}`, DEV1);
  }

  // C6b (idx 7, day 7): rename b.ts -> lib/b.ts with an edit (7/8 similar).
  // Every earlier b.ts reference must resolve to lib/b.ts (alias test).
  await execFileAsync("git", ["mv", "b.ts", "lib/b.ts"], { cwd: repo });
  bLines.push("b7");
  await write("lib/b.ts", bLines);
  await commit(7, "refactor: move b", DEV1);

  // C7..C11 (idx 8..12, days 8..12): c.ts + x.ts co-change five times.
  for (let k = 1; k <= 5; k += 1) {
    cLines.push(`c${k}`);
    xLines.push(`x${k}`);
    await write("c.ts", cLines);
    await write("x.ts", xLines);
    await commit(7 + k, `feat: cx ${k}`, DEV2);
  }

  // ---- replay range starts at day 100 ----

  // D1 (idx 13, day 101): d.ts alone while (d,e) is cold — the control.
  dLines.push("d1");
  await write("d.ts", dLines);
  await commit(101, "feat: d groundwork", DEV1);

  // D2..D6 (idx 14..18, days 102..106): d.ts + e.ts five times.
  for (let k = 1; k <= 5; k += 1) {
    dLines.push(`d${k + 1}`);
    eLines.push(`e${k}`);
    await write("d.ts", dLines);
    await write("e.ts", eLines);
    await commit(101 + k, `feat: de ${k}`, DEV2);
  }

  // D7 (idx 19, day 107): d.ts alone -> FIRES (d->e, conf 5/6, shared 5).
  dLines.push("d7");
  await write("d.ts", dLines);
  await commit(107, "feat: d only", DEV1);

  // D8 (idx 20, day 108): e.ts alone by the same author -> the corrective
  // edit for D7, and itself FIRES the reverse direction (e->d, conf 5/5).
  eLines.push("e6");
  await write("e.ts", eLines);
  await commit(108, "fix: catch up e", DEV1);

  // DX (idx 21, day 110): change c.ts and DELETE x.ts in one commit — both
  // sides changed, so no firing; x.ts is dead afterwards.
  cLines.push("c6");
  await write("c.ts", cLines);
  await rm(join(repo, "x.ts"));
  await commit(110, "refactor: fold x into c", DEV2);

  // DC (idx 22, day 111): c.ts alone. (c,x) is hot (shared 6, conf 1.0) but
  // x.ts is deleted -> the shipped presentPaths rule keeps it silent.
  cLines.push("c7");
  await write("c.ts", cLines);
  await commit(111, "feat: c alone", DEV3);

  // (excluded, day 112): a bot edit of a.ts — never a CU.
  aLines.push("abot");
  await write("a.ts", aLines);
  await commit(112, "chore(deps): bump", {
    name: "renovate[bot]",
    email: "renovate[bot]@users.noreply.github.com",
  });

  // (excluded, day 113): format-only reindent of a.ts — never a CU.
  aLines[0] = "  a0";
  await write("a.ts", aLines);
  await commit(113, "style: reindent a", DEV3);

  // DL (idx 23, day 114): 51 files (a.ts + 46 fillers + 4 new) — a replay
  // unit that FIRES (a -> lib/b.ts, conf 6/6) but must add no window
  // evidence for a.ts.
  aLines.push("aDL");
  await write("a.ts", aLines);
  for (const f of fillers) await write(f, ["f", "f2"]);
  await write("g1.ts", ["g", "g2"]);
  for (let k = 1; k <= 4; k += 1) await write(`n${k}.ts`, ["n"]);
  await commit(114, "feat: broad sweep", DEV2);

  // DA (idx 24, day 115): a.ts alone -> FIRES with confidence EXACTLY 1.0
  // (6/6). If DL had counted as a revision of a.ts it would be 6/7.
  aLines.push("aDA");
  await write("a.ts", aLines);
  await commit(115, "feat: a again", DEV3);

  // F1..F20 (idx 25..44, days 116..135): g1.ts alone — closes every
  // look-ahead window; no pairs involve g1 (its co-changes were all in
  // large changesets).
  const gLines = ["g", "g2"];
  for (let k = 1; k <= 20; k += 1) {
    gLines.push(`g${k + 2}`);
    await write("g1.ts", gLines);
    await commit(115 + k, `chore: filler ${k}`, DEV4);
  }

  const stream = await extractCoChangeStream(repo, {
    seedISO: SEED,
    endISO: END,
  });

  // Stream shape. 47 raw commits; bot + format-only excluded -> 45 CUs.
  eq(stream.meta.stats.raw, 47, "stream: 47 raw commits");
  eq(stream.meta.stats.bots, 1, "stream: one bot excluded");
  eq(stream.meta.stats.formatOnly, 1, "stream: one format-only excluded");
  eq(stream.meta.stats.cus, 45, "stream: 45 CUs");
  eq(stream.meta.stats.large, 2, "stream: C0 and DL are large");
  eq(stream.meta.seedRev, null, "stream: no commit before the seed date");
  eq(stream.aliveAtStart.length, 0, "stream: empty alive set at start");

  // Rename alias: C1 (idx 1) touched a.ts and b.ts; b.ts resolves forward.
  eq(
    stream.cus[1].files.includes("lib/b.ts"),
    true,
    "alias: C1 b.ts -> lib/b.ts",
  );
  eq(stream.cus[7].files.length, 1, "alias: the rename CU carries one file");
  eq(stream.cus[7].files[0], "lib/b.ts", "alias: rename CU file identity");
  eq(stream.cus[21].dels.includes("x.ts"), true, "presence: DX deletes x.ts");

  const result = replayCoChange(stream.cus, {
    replayFromSec: t(REPLAY_FROM_DAY),
    K: 20,
    windowCommits: 1000,
    refreshEvery: 1,
    aliveAtStart: new Set(stream.aliveAtStart),
  });

  // Hand-derived events, chronological:
  //   E1 idx 19 D7:  d.ts -> e.ts, conf 5/6, corrected by D8 (same author)
  //   E2 idx 20 D8:  e.ts -> d.ts, conf 5/5, never corrected, no control
  //   E3 idx 23 DL:  a.ts -> lib/b.ts, conf 6/6, never corrected
  //   E4 idx 24 DA:  a.ts -> lib/b.ts, conf EXACTLY 1.0 (DL added no
  //                  evidence), never corrected; last complete index (44-20)
  eq(result.events.length, 4, "replay: four firing events");
  const [e1, e2, e3, e4] = result.events;
  eq(e1.i, 19, "E1 index");
  eq(e1.changed, "d.ts", "E1 changed");
  eq(e1.untouched, "e.ts", "E1 untouched");
  eq(e1.confidence, 5 / 6, "E1 confidence 5/6");
  eq(e1.shared, 5, "E1 shared");
  eq(e1.corrective, true, "E1 corrected by D8");
  eq(e1.complete, true, "E1 complete");
  eq(e1.control, 13, "E1 control matched to D1 (nearest cold commit)");

  eq(e2.i, 20, "E2 index");
  eq(e2.changed, "e.ts", "E2 changed");
  eq(e2.untouched, "d.ts", "E2 untouched");
  eq(e2.confidence, 1.0, "E2 confidence 5/5");
  eq(e2.corrective, false, "E2 never corrected");
  eq(e2.control, null, "E2 has no cold control commit");

  eq(e3.i, 23, "E3 index (the large CU is a replay unit)");
  eq(e3.changed, "a.ts", "E3 changed");
  eq(e3.untouched, "lib/b.ts", "E3 untouched is the renamed identity");
  eq(e3.corrective, false, "E3 never corrected");

  eq(e4.i, 24, "E4 index");
  eq(e4.confidence, 1.0, "E4 confidence exactly 1.0 — DL added no evidence");
  eq(e4.corrective, false, "E4 never corrected");
  eq(e4.complete, true, "E4 look-ahead window exactly complete");

  // The deleted partner never fires: no event involves c.ts or x.ts.
  eq(
    result.events.some((e) => e.changed === "c.ts" || e.untouched === "x.ts"),
    false,
    "deleted partner: (c,x) silent after the deletion",
  );

  // Precision arithmetic, hand-derived: 4 complete events, 1 corrective ->
  // precision 0.25; one matched control (D1) which IS corrective -> 1.0.
  const p = precisionOf(result);
  eq(p.completeEvents, 4, "precision: complete events");
  eq(p.corrective, 1, "precision: corrective count");
  eq(p.precision, 0.25, "precision: 1/4");
  eq(p.matchedEvents, 1, "precision: one matched event");
  eq(p.matchedPrecision, 1.0, "precision: matched-pair arm");
  eq(p.controls, 1, "precision: one control");
  eq(p.controlPrecision, 1.0, "precision: control corrective (D1 -> D8)");

  // Noise: 32 replayed CUs (idx 13..44), 4 warnings, one per firing CU.
  eq(result.noise.replayedCUs, 32, "noise: replayed CUs");
  eq(result.noise.warningTotal, 4, "noise: total warnings");
  eq(result.noise.warningCUs, 4, "noise: CUs with a warning");
  eq(result.noise.warningsPerCU, 4 / 32, "noise: rate 0.125");

  await rm(repo, { recursive: true, force: true });
}

async function main() {
  pureChecks();
  await gitFixture();
  if (failures.length > 0) {
    console.error(`COCHANGE FIXTURE FAILED (${failures.length}/${checks}):`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`cochange fixture: all ${checks} checks passed`);
}

await main();
