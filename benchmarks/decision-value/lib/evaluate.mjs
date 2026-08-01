/**
 * Stage 2 — cell evaluation (docs/11 §3–§6).
 *
 * Everything here consumes the Stage 1 timeline plus (optionally) a
 * `dowsing analyze --json` report at the split, and is cheap enough to re-run
 * on every formula change. A "ranking" is just a map fileId -> score; the
 * shipped CLI, recomputed variants and baselines all enter through the same
 * door (ranking in, report out).
 */
import {
  DTS,
  days,
  hash32,
  isoToSec,
  addMonthsUTC,
  median,
  rankNormalize,
  rng,
} from "./common.mjs";

const EPISODE_GAP_DAYS = 14;

/** Touch = visible non-blank change by a non-excluded CU. */
const cuIncluded = (cu) => !cu.bot && !cu.sweep && !cu.bump;

/**
 * Accumulate proxy masses over [fromSec, toSec).
 * Returns Map(fileId -> {p1, p2s, p2l, p3b14, p3b30, p3b60, p3a, p4}), plus
 * label coverage counts for the degeneracy guard.
 */
export function accumulateMasses(timeline, fromSec, toSec) {
  const mass = new Map();
  const get = (id) => {
    let m = mass.get(id);
    if (m === undefined) {
      m = {
        p1: 0,
        p2s: 0,
        p2l: 0,
        p3b14: 0,
        p3b30: 0,
        p3b60: 0,
        p3a: 0,
        p4: 0,
        p6wide: 0,
      };
      mass.set(id, m);
    }
    return m;
  };
  const touchTimes = new Map(); // fileId -> [t]
  const coverage = { cus: 0, strict: 0, loose: 0, reverts: 0 };
  const bySha = new Map(timeline.cus.map((c) => [c.sha, c]));

  for (const cu of timeline.cus) {
    if (cu.t < fromSec || cu.t >= toSec) continue;
    // Rework deaths are pre-filtered at extraction (excluded CUs produce none).
    for (const f of cu.files) {
      if (f.d14 + f.d30 + f.d60 === 0) continue;
      const m = get(f.id);
      m.p3b14 += f.d14;
      m.p3b30 += f.d30;
      m.p3b60 += f.d60;
    }
    if (!cuIncluded(cu)) continue;
    coverage.cus++;
    if (cu.fixStrict) coverage.strict++;
    if (cu.fixLoose) coverage.loose++;
    if (cu.revert) coverage.reverts++;

    const visible = cu.files.filter((f) => f.add + f.del > 0);
    const totalChanged = visible.reduce((a, f) => a + f.add + f.del, 0);
    for (const f of visible) {
      const m = get(f.id);
      m.p1 += 1;
      // p6wide: how many other files this CU dragged along — the future
      // shotgun-edit mass that amplification claims to predict.
      m.p6wide += visible.length - 1;
      if (cu.fixStrict) m.p2s += (f.add + f.del) / totalChanged;
      if (cu.fixLoose) m.p2l += (f.add + f.del) / totalChanged;
      let ts = touchTimes.get(f.id);
      if (ts === undefined) touchTimes.set(f.id, (ts = []));
      ts.push(cu.t);
    }
    if (cu.revert) {
      const targetSha = timeline.revertTargets[cu.sha];
      let target = null;
      if (targetSha !== undefined) {
        target =
          bySha.get(targetSha) ??
          timeline.cus.find((c) => c.sha.startsWith(targetSha)) ??
          null;
      }
      const src = target ?? cu;
      const srcVisible = src.files.filter((f) => f.add + f.del > 0);
      const srcTotal = srcVisible.reduce((a, f) => a + f.add + f.del, 0);
      for (const f of srcVisible)
        get(f.id).p4 += (f.add + f.del) / (srcTotal || 1);
    }
  }

  // P3a: returns within an episode (gap <= 14 d), episodes windowed here.
  for (const [id, ts] of touchTimes) {
    ts.sort((a, b) => a - b);
    let returns = 0;
    for (let i = 1; i < ts.length; i++)
      if (ts[i] - ts[i - 1] <= days(EPISODE_GAP_DAYS)) returns++;
    if (returns > 0) get(id).p3a = returns;
  }
  return { mass, coverage };
}

/** Input-window churn variants for recomputed rankings (docs/11 §6, addendum). */
export function churnVariants(timeline, splitSec) {
  const w = (monthsSec) => {
    const from = splitSec - monthsSec;
    const counts = new Map();
    for (const cu of timeline.cus) {
      if (cu.t < from || cu.t >= splitSec || !cuIncluded(cu)) continue;
      for (const f of cu.files)
        if (f.add + f.del > 0) counts.set(f.id, (counts.get(f.id) ?? 0) + 1);
    }
    return counts;
  };
  const decay = (halfLifeDays) => {
    const from = splitSec - 365.25 * 86400;
    const scores = new Map();
    for (const cu of timeline.cus) {
      if (cu.t < from || cu.t >= splitSec || !cuIncluded(cu)) continue;
      const wgt = 0.5 ** ((splitSec - cu.t) / days(halfLifeDays));
      for (const f of cu.files)
        if (f.add + f.del > 0) scores.set(f.id, (scores.get(f.id) ?? 0) + wgt);
    }
    return scores;
  };
  return {
    w12: w(365.25 * 86400),
    w6: w((365.25 / 2) * 86400),
    w3: w((365.25 / 4) * 86400),
    decay30: decay(30),
    decay90: decay(90),
  };
}

/**
 * Input-window decomposed metrics as rankings — the predictive-validity
 * probe (docs/04 §B-2 "predictive validity: pending"). `amp` ranks by the
 * file's median co-changed-file count, with a visibility floor of 3 touches
 * (the coupling min-revisions precedent) so single-touch files don't flood
 * the menu with ties; `chronic` ranks by intrinsic-time decile occupancy.
 */
export function decomposedRankings(timeline, splitSec) {
  const from = splitSec - 365.25 * 86400;
  const cus = timeline.cus.filter(
    (cu) => cu.t >= from && cu.t < splitSec && cuIncluded(cu),
  );
  const B = Math.min(10, cus.length);
  const coCounts = new Map();
  const deciles = new Map();
  cus.forEach((cu, idx) => {
    const visible = cu.files.filter((f) => f.add + f.del > 0);
    const dec = cus.length === 0 ? 0 : Math.floor((idx * B) / cus.length);
    for (const f of visible) {
      let cc = coCounts.get(f.id);
      if (cc === undefined) coCounts.set(f.id, (cc = []));
      cc.push(visible.length - 1);
      let d = deciles.get(f.id);
      if (d === undefined) deciles.set(f.id, (d = new Set()));
      d.add(dec);
    }
  });
  const amp = new Map();
  for (const [id, cc] of coCounts) amp.set(id, cc.length >= 3 ? median(cc) : 0);
  const chronic = new Map();
  for (const [id, d] of deciles) chronic.set(id, d.size);
  return { amp, chronic };
}

/**
 * Build one cell: population, masses, rankings.
 *
 * analyzeReport: parsed `dowsing analyze --json` at the split, or null.
 * When present it defines the population (docs/11 §2.4); otherwise the
 * timeline snapshot does (flagged `populationSource: "timeline"`).
 */
export function buildCell(timeline, splitISO, opts = {}) {
  const { outcomeMonths = 12, analyzeReport = null } = opts;
  const splitSec = isoToSec(splitISO);
  const outEndSec = isoToSec(addMonthsUTC(splitISO, outcomeMonths));
  const snap = timeline.snapshots[splitISO];
  if (snap === undefined) throw new Error(`no snapshot for ${splitISO}`);

  const pathToId = new Map();
  for (const [idStr, [path]] of Object.entries(snap))
    pathToId.set(path, Number(idStr));

  // --- population ---------------------------------------------------------
  const population = new Map(); // id -> {path, loc, cognitive|null, cliScore|null}
  let popOnlyAnalyze = 0;
  let popOnlyTimeline = 0;
  if (analyzeReport !== null) {
    for (const f of analyzeReport.files) {
      if (DTS.test(f.path)) continue;
      const id = pathToId.get(f.path);
      if (id === undefined) {
        popOnlyAnalyze++;
        continue; // not in timeline: no mass can ever land on it; skip with count
      }
      population.set(id, {
        path: f.path,
        loc: f.loc,
        cognitive: f.complexity?.cognitive ?? null,
        cliScore: f.hotspot?.score ?? null,
        graphDependents: f.graph?.dependents ?? null,
        graphTransitive: f.graph?.transitiveDependents ?? null,
      });
    }
    popOnlyTimeline = Object.keys(snap).length - population.size - 0;
  } else {
    for (const [idStr, [path, lines]] of Object.entries(snap))
      population.set(Number(idStr), {
        path,
        loc: lines,
        cognitive: null,
        cliScore: null,
      });
  }

  // --- masses -------------------------------------------------------------
  const outcome = accumulateMasses(timeline, splitSec, outEndSec);
  const input = accumulateMasses(timeline, splitSec - 365.25 * 86400, splitSec);
  const churn = churnVariants(timeline, splitSec);

  const fileById = new Map(timeline.files.map((f) => [f.id, f]));
  const classes = { reachable: {}, born: {}, filtered: {} };
  for (const key of PROXIES) {
    classes.reachable[key] = 0;
    classes.born[key] = 0;
    classes.filtered[key] = 0;
  }
  for (const [id, m] of outcome.mass) {
    const file = fileById.get(id);
    const born =
      file !== undefined && file.birthT !== null && file.birthT >= splitSec;
    for (const key of PROXIES) {
      if (population.has(id)) classes.reachable[key] += m[key];
      else if (born) classes.born[key] += m[key];
      else classes.filtered[key] += m[key];
    }
  }

  // --- rankings -----------------------------------------------------------
  const ids = [...population.keys()];
  const locOf = (id) => population.get(id).loc;
  const churnOf = (map) => (id) => map.get(id) ?? 0;
  const product = (freqMap) => {
    const rf = rankNormalize(ids.map(churnOf(freqMap)));
    const rl = rankNormalize(ids.map(locOf));
    const score = new Map();
    for (const id of ids) {
      const c = churnOf(freqMap)(id);
      score.set(id, c === 0 ? 0 : rf(c) * rl(locOf(id)));
    }
    return score;
  };
  const raw = (fn) => new Map(ids.map((id) => [id, fn(id)]));

  const rankings = {
    hotspot: product(churn.w12),
    hotspot_w6: product(churn.w6),
    hotspot_w3: product(churn.w3),
    hotspot_decay90: product(churn.decay90),
    loc: raw(locOf),
    churn: raw(churnOf(churn.w12)),
    recency: raw(churnOf(churn.decay30)),
  };
  if (analyzeReport !== null) {
    rankings.hotspot_cli = raw((id) => population.get(id).cliScore ?? 0);
    rankings.cognitive = raw((id) => population.get(id).cognitive ?? 0);
  }
  const decomposed = decomposedRankings(timeline, splitSec);
  rankings.amp = raw(churnOf(decomposed.amp));
  rankings.chronic = raw(churnOf(decomposed.chronic));
  if (
    analyzeReport !== null &&
    analyzeReport.files.some((f) => f.graph !== null && f.graph !== undefined)
  ) {
    rankings.dependents = raw((id) => population.get(id).graphDependents ?? 0);
    rankings.transitive = raw((id) => population.get(id).graphTransitive ?? 0);
  }
  for (const key of PROXIES)
    rankings[`persist_${key}`] = raw((id) => input.mass.get(id)?.[key] ?? 0);

  return {
    splitISO,
    splitSec,
    outcomeMonths,
    population,
    populationSource: analyzeReport !== null ? "analyze" : "timeline",
    popOnlyAnalyze,
    popOnlyTimeline,
    outcome,
    input,
    churn,
    classes,
    rankings,
  };
}

export const PROXIES = [
  "p1",
  "p6wide",
  "p2s",
  "p2l",
  "p3b14",
  "p3b30",
  "p3b60",
  "p3a",
  "p4",
];

/** Menu = top-k ids by score desc, path asc (docs/11 §5.1). */
export function menuOf(cell, scoreMap, k) {
  const rows = [...cell.population.entries()].map(([id, p]) => ({
    id,
    path: p.path,
    score: scoreMap.get(id) ?? 0,
  }));
  rows.sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1));
  return rows.slice(0, k).map((r) => r.id);
}

/** Metrics of one menu against one proxy (docs/11 §5.2). */
export function menuMetrics(cell, menuIds, proxyKey) {
  const y = (id) => cell.outcome.mass.get(id)?.[proxyKey] ?? 0;
  const reachable = cell.classes.reachable[proxyKey];
  if (reachable === 0) return null; // insufficient cell for this proxy
  const ys = [...cell.population.keys()].map(y).sort((a, b) => b - a);
  const k = menuIds.length;
  const oracleSum = ys.slice(0, k).reduce((a, b) => a + b, 0);
  const oracle3 = ys.slice(0, 3).reduce((a, b) => a + b, 0);
  const menuYs = menuIds.map(y).sort((a, b) => b - a);
  const capSum = menuYs.reduce((a, b) => a + b, 0);
  const kloc =
    menuIds.reduce((a, id) => a + cell.population.get(id).loc, 0) / 1000;
  return {
    cap: capSum / reachable,
    ocap: oracleSum === 0 ? null : capSum / oracleSum,
    dens: capSum / Math.max(kloc, 0.05),
    best3:
      oracle3 === 0
        ? null
        : menuYs.slice(0, 3).reduce((a, b) => a + b, 0) / oracle3,
    mean3: oracle3 === 0 ? null : (3 * capSum) / k / oracle3,
  };
}

/**
 * Null band for a cell/proxy/k: OCap and Dens quantiles of 1000 random menus.
 * Returns a scorer: given a value, its percentile within the band.
 */
export function nullBand(cell, proxyKey, k, seedStr, draws = 1000) {
  const ids = [...cell.population.keys()];
  if (ids.length === 0) return null;
  // Precompute per-file values so a draw is O(k), not O(pop log pop).
  const ys = ids.map((id) => cell.outcome.mass.get(id)?.[proxyKey] ?? 0);
  const klocs = ids.map((id) => cell.population.get(id).loc / 1000);
  const oracleSum = [...ys]
    .sort((a, b) => b - a)
    .slice(0, Math.min(k, ids.length))
    .reduce((a, b) => a + b, 0);
  const rand = rng(hash32(seedStr) ^ 20260801);
  const idx = ids.map((_, i) => i);
  const n = Math.min(k, ids.length);
  const ocaps = [];
  const denss = [];
  for (let d = 0; d < draws; d++) {
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(rand() * (idx.length - i));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    let sy = 0;
    let sk = 0;
    for (let i = 0; i < n; i++) {
      sy += ys[idx[i]];
      sk += klocs[idx[i]];
    }
    if (oracleSum > 0) ocaps.push(sy / oracleSum);
    denss.push(sy / Math.max(sk, 0.05));
  }
  ocaps.sort((a, b) => a - b);
  denss.sort((a, b) => a - b);
  const pctl = (sorted, v) => {
    if (sorted.length === 0 || v === null) return null;
    let below = 0;
    let eq = 0;
    for (const x of sorted) {
      if (x < v) below++;
      else if (x === v) eq++;
    }
    return (below + eq / 2) / sorted.length;
  };
  return {
    pctlOCap: (v) => pctl(ocaps, v),
    pctlDens: (v) => pctl(denss, v),
  };
}

/** Jaccard overlap of two id sets. */
export function jaccard(a, b) {
  const sa = new Set(a);
  const sb = new Set(b);
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  const union = sa.size + sb.size - inter;
  return union === 0 ? null : inter / union;
}

/**
 * Sub-claim data: fix episodes with predictors from the nearest preceding
 * split snapshot (docs/11 §7). Returns episode records for one repository.
 */
export function fixEpisodes(timeline, splitISOs, analyzeBySplit, endSec) {
  const splits = [...splitISOs].sort((a, b) => (a < b ? -1 : 1));
  const splitSecs = splits.map(isoToSec);
  const firstSec = splitSecs[0];

  // Per-file touch times (visible, non-excluded) plus fix flags per CU.
  const touches = new Map();
  for (const cu of timeline.cus) {
    if (!cuIncluded(cu)) continue;
    for (const f of cu.files) {
      if (f.add + f.del === 0) continue;
      let list = touches.get(f.id);
      if (list === undefined) touches.set(f.id, (list = []));
      list.push({
        t: cu.t,
        fix: cu.fixStrict || cu.fixLoose,
        strict: cu.fixStrict,
      });
    }
  }

  const predictorAt = (sec) => {
    let chosen = null;
    for (let i = 0; i < splitSecs.length; i++)
      if (splitSecs[i] <= sec) chosen = i;
    return chosen;
  };

  const episodes = [];
  const initiations = new Map(); // `${fileId}|${splitIdx}` -> count
  for (const [id, list] of touches) {
    list.sort((a, b) => a.t - b.t);
    let ep = null;
    for (const touch of list) {
      if (ep !== null && touch.t - ep.last <= days(EPISODE_GAP_DAYS)) {
        ep.attempts++;
        ep.last = touch.t;
        continue;
      }
      if (ep !== null) episodes.push(ep);
      const si = predictorAt(touch.t);
      ep =
        touch.t >= firstSec && touch.t < endSec && si !== null
          ? {
              fileId: id,
              start: touch.t,
              last: touch.t,
              attempts: 1,
              fix: touch.fix,
              strict: touch.strict,
              splitIdx: si,
            }
          : null;
      // Initiations feed the contrast in initiationContrast(): fix episodes
      // only, and only within 92 days of the predictor split so every split
      // contributes a uniform exposure window.
      if (ep !== null && touch.fix && touch.t - splitSecs[si] <= days(92)) {
        const key = `${id}|${si}`;
        initiations.set(key, (initiations.get(key) ?? 0) + 1);
      }
    }
    if (ep !== null) episodes.push(ep);
  }

  // Attach predictors.
  const out = [];
  for (const ep of episodes) {
    const iso = splits[ep.splitIdx];
    const report = analyzeBySplit.get(iso);
    if (report === undefined) continue;
    const snap = timeline.snapshots[iso];
    const rec = snap?.[ep.fileId];
    if (rec === undefined) continue; // born after that split
    const [path] = rec;
    const af = report.byPath.get(path);
    if (af === undefined || af.loc === 0) continue;
    out.push({
      fileId: ep.fileId,
      splitISO: iso,
      attempts: ep.attempts,
      fix: ep.fix,
      strict: ep.strict,
      loc: af.loc,
      churn12: af.churn,
      cxDensity: (af.cognitive ?? 0) / Math.max(af.loc, 1),
    });
  }
  return { episodes: out, initiations };
}

/**
 * Initiation contrast — the other half of the sub-claim test (docs/11 §7).
 * Per (split, population file): does trouble START more often in cx-dense
 * files? Stratified by LoC terciles only (churn is nearly the outcome here,
 * so it is not controlled — an acknowledged asymmetry with the attempts
 * contrast). Rate = P(>=1 episode initiated in the following quarter).
 */
/**
 * Rank-based terciles: stable under heavy ties (a third of real populations
 * share cognitive = 0, which collapses value-based tercile boundaries).
 * Returns a per-datum group array aligned with `values`.
 */
function tercileGroups(values) {
  const order = values
    .map((v, i) => [v, i])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const groups = new Array(values.length);
  const third = Math.floor(values.length / 3);
  order.forEach(([, i], rank) => {
    groups[i] = rank < third ? 0 : rank >= values.length - third ? 2 : 1;
  });
  return groups;
}

export function initiationContrast(
  timeline,
  splitISOs,
  analyzeBySplit,
  initiations,
  { minPerSide = 20 } = {},
) {
  const splits = [...splitISOs].sort((a, b) => (a < b ? -1 : 1));
  const points = [];
  for (let si = 0; si < splits.length; si++) {
    const iso = splits[si];
    const report = analyzeBySplit.get(iso);
    const snap = timeline.snapshots[iso];
    if (report === undefined || snap === undefined) continue;
    for (const [idStr, [path]] of Object.entries(snap)) {
      const af = report.byPath.get(path);
      if (af === undefined || af.loc === 0) continue;
      points.push({
        started: (initiations.get(`${idStr}|${si}`) ?? 0) >= 1 ? 1 : 0,
        loc: af.loc,
        cxDensity: (af.cognitive ?? 0) / Math.max(af.loc, 1),
      });
    }
  }
  if (points.length < 100) return { usable: false, n: points.length };
  const locG = tercileGroups(points.map((p) => Math.log1p(p.loc)));
  const cxG = tercileGroups(points.map((p) => p.cxDensity));
  const strata = new Map();
  points.forEach((p, i) => {
    let s = strata.get(locG[i]);
    if (s === undefined) strata.set(locG[i], (s = { lo: [], hi: [] }));
    if (cxG[i] === 0) s.lo.push(p.started);
    else if (cxG[i] === 2) s.hi.push(p.started);
  });
  const deltas = [];
  for (const s of strata.values()) {
    if (s.lo.length < minPerSide || s.hi.length < minPerSide) continue;
    const rate = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    deltas.push(rate(s.hi) - rate(s.lo));
  }
  return {
    usable: deltas.length >= 2,
    n: points.length,
    strata: deltas.length,
    medianDelta: median(deltas),
    positiveStrata: deltas.filter((d) => d > 0).length,
  };
}

/**
 * Stratified contrast (docs/11 §7): within LoC x churn terciles, compare
 * P(attempts >= 2) between top and bottom cx_density terciles.
 */
export function subclaimContrast(episodes, { minPerSide = 5 } = {}) {
  const fixEps = episodes.filter((e) => e.fix);
  if (fixEps.length < 30) return { usable: false, n: fixEps.length };
  const locG = tercileGroups(fixEps.map((e) => Math.log1p(e.loc)));
  const chG = tercileGroups(fixEps.map((e) => Math.log1p(e.churn12)));
  const cxG = tercileGroups(fixEps.map((e) => e.cxDensity));
  const strata = new Map();
  fixEps.forEach((e, i) => {
    const key = `${locG[i]}|${chG[i]}`;
    let s = strata.get(key);
    if (s === undefined) strata.set(key, (s = { lo: [], hi: [] }));
    if (cxG[i] === 0) s.lo.push(e.attempts >= 2 ? 1 : 0);
    else if (cxG[i] === 2) s.hi.push(e.attempts >= 2 ? 1 : 0);
  });
  const deltas = [];
  for (const s of strata.values()) {
    if (s.lo.length < minPerSide || s.hi.length < minPerSide) continue;
    const rate = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    deltas.push(rate(s.hi) - rate(s.lo));
  }
  return {
    usable: deltas.length >= 3,
    n: fixEps.length,
    strata: deltas.length,
    medianDelta: median(deltas),
    positiveStrata: deltas.filter((d) => d > 0).length,
  };
}
