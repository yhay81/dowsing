/**
 * Co-change warning usefulness study — pure logic (docs/12-rethink.md, the
 * pre-registered section "事前登録: co-change 警告の有用性研究").
 *
 * Mirrors of the shipped code, kept literally identical so the study measures
 * the warning that actually ships (same discipline as common.mjs mirroring
 * log.ts):
 *   - computeCouplingPairs   mirrors computeFileCoupling in
 *     packages/cli/src/core/metrics/coupling.ts (defaults: minRevisions 5,
 *     minShared 5, minDegree 0.3, maxChangesetSize 50, limit 500 — the pair
 *     list the report carries is the top 500 by degree, so a pair below the
 *     cut can never fire in the shipped tool and must not fire here either).
 *   - selectMissedCoChanges  mirrors selectMissedFileCoChanges in
 *     packages/cli/src/core/ci/diff.ts (defaults: minConfidence 0.6,
 *     minShared 5, limit 3, presentPaths excludes deleted partners).
 *
 * The replay itself (replayCoChange) is study code, not a mirror: it walks the
 * change-unit stream in order, freezes the pair set every `refreshEvery` CUs
 * over a sliding window of the last `windowCommits` CUs (the shipped
 * proper-time default window), fires the shipped selection at each CU, and
 * scores the pre-registered outcome: a corrective edit of the untouched
 * partner by the same author within K change units.
 */

/** Shipped coupling defaults (coupling.ts DEFAULTS). */
export const COUPLING_DEFAULTS = {
  minRevisions: 5,
  minShared: 5,
  minDegree: 0.3,
  maxChangesetSize: 50,
  limit: 500,
};

/** Shipped selection defaults (diff.ts CoChangeWarningOptions). */
export const SELECT_DEFAULTS = {
  minConfidence: 0.6,
  minShared: 5,
  limit: 3,
};

const pairKey = (a, b) => (a < b ? `${a}\0${b}` : `${b}\0${a}`);
export const directedKey = (changed, untouched) => `${changed}\0${untouched}`;

/**
 * Mirror of computeFileCoupling (coupling.ts). `changesets` is an array of
 * path arrays, one per commit, paths already rename-resolved and
 * path-excluded. Large changesets are skipped by their RAW length before
 * dedupe, exactly as the shipped code checks `commit.files` length.
 */
export function computeCouplingPairs(changesets, filters = {}) {
  const f = { ...COUPLING_DEFAULTS, ...filters };
  const revisions = new Map();
  const sharedCounts = new Map();
  let excludedLargeChangesets = 0;
  for (const raw of changesets) {
    if (raw.length > f.maxChangesetSize) {
      excludedLargeChangesets += 1;
      continue;
    }
    if (raw.length < 1) continue;
    // The shipped code sorts with the default comparator; this explicit one
    // is byte-identical for strings (UTF-16 code-unit order, NOT locale).
    const elements = [...new Set(raw)].sort((x, y) =>
      x < y ? -1 : x > y ? 1 : 0,
    );
    for (const e of elements) revisions.set(e, (revisions.get(e) ?? 0) + 1);
    for (let i = 0; i < elements.length; i += 1) {
      for (let j = i + 1; j < elements.length; j += 1) {
        const key = `${elements[i]}\0${elements[j]}`;
        sharedCounts.set(key, (sharedCounts.get(key) ?? 0) + 1);
      }
    }
  }
  const pairs = [];
  for (const [key, shared] of sharedCounts) {
    if (shared < f.minShared) continue;
    const sep = key.indexOf("\0");
    const a = key.slice(0, sep);
    const b = key.slice(sep + 1);
    const revA = revisions.get(a) ?? 0;
    const revB = revisions.get(b) ?? 0;
    if (revA < f.minRevisions || revB < f.minRevisions) continue;
    const degree = (2 * shared) / (revA + revB);
    if (degree < f.minDegree) continue;
    pairs.push({
      a,
      b,
      shared,
      revisionsA: revA,
      revisionsB: revB,
      degree,
      confidenceAtoB: shared / revA,
      confidenceBtoA: shared / revB,
    });
  }
  pairs.sort(
    (x, y) =>
      y.degree - x.degree ||
      y.shared - x.shared ||
      x.a.localeCompare(y.a) ||
      x.b.localeCompare(y.b),
  );
  return {
    pairs: pairs.slice(0, f.limit),
    totalPairs: pairs.length,
    excludedLargeChangesets,
  };
}

/**
 * Mirror of selectMissedFileCoChanges (diff.ts). Returns EVERY candidate that
 * passes the thresholds, sorted exactly as shipped; the caller slices to the
 * shipped limit (3) for firing events — the slice after this sort is
 * byte-identical to the shipped `slice(0, limit)`. Keeping the full list lets
 * the study distinguish "hot but cut by the limit" from "cold" when it picks
 * control commits.
 */
export function selectMissedCoChanges(pairs, changedPaths, options = {}) {
  const minConfidence = options.minConfidence ?? SELECT_DEFAULTS.minConfidence;
  const minShared = options.minShared ?? SELECT_DEFAULTS.minShared;
  const ignored = new Set(
    (options.ignorePairs ?? []).map(([a, b]) => pairKey(a, b)),
  );
  const candidates = [];
  for (const pair of pairs) {
    const aChanged = changedPaths.has(pair.a);
    const bChanged = changedPaths.has(pair.b);
    if (aChanged === bChanged) continue; // both touched / neither touched
    if (ignored.has(pairKey(pair.a, pair.b))) continue;
    const changed = aChanged ? pair.a : pair.b;
    const untouched = aChanged ? pair.b : pair.a;
    if (
      options.presentPaths !== undefined &&
      !options.presentPaths.has(untouched)
    )
      continue;
    const revisionsChanged = aChanged ? pair.revisionsA : pair.revisionsB;
    const confidence = aChanged ? pair.confidenceAtoB : pair.confidenceBtoA;
    if (confidence < minConfidence || pair.shared < minShared) continue;
    candidates.push({
      changed,
      untouched,
      shared: pair.shared,
      revisionsChanged,
      confidence,
    });
  }
  candidates.sort(
    (x, y) =>
      y.confidence - x.confidence ||
      y.shared - x.shared ||
      x.changed.localeCompare(y.changed),
  );
  return candidates;
}

/**
 * Replay the change-unit stream and score the pre-registered metric.
 *
 * `cus` is the chronological stream from extractCoChangeStream: every CU is a
 * non-merge, non-bot, non-format-only, non-ignore-revs commit (the shipped
 * collectGitHistory exclusions), with rename-resolved, path-excluded file
 * identities. CUs with an empty file list still occupy window and K slots,
 * as they do in the shipped window.
 *
 * opts:
 *   replayFromSec  — first CU at or after this time is a replay unit; earlier
 *                    CUs only seed the window and the alive set.
 *   K              — pre-registered look-ahead in change units (20).
 *   windowCommits  — shipped proper-time window (1000 CUs).
 *   refreshEvery   — pair-set freeze granularity in CUs. The shipped tool
 *                    recomputes per PR; freezing every N CUs is the study's
 *                    stated approximation (must be reported with results).
 *   coupling / select — threshold overrides (default: shipped defaults).
 *   aliveAtStart   — Set of file identities present at the stream start.
 *
 * Returns { events, controls, noise, replay } — see the runner for shaping.
 */
export function replayCoChange(cus, opts) {
  const {
    replayFromSec,
    K,
    windowCommits,
    refreshEvery,
    coupling = {},
    select = {},
    aliveAtStart = new Set(),
  } = opts;
  const selectLimit = select.limit ?? SELECT_DEFAULTS.limit;

  const n = cus.length;
  const fileSets = new Array(n);
  for (let i = 0; i < n; i += 1) fileSets[i] = new Set(cus[i].files);

  // Aliveness timeline: per file, the CU indices where its state toggles.
  // State BEFORE CU i = state after applying CUs 0..i-1.
  const alive = new Set(aliveAtStart);
  const toggles = new Map(); // path -> [{ i, alive }]
  const recordToggle = (path, i, isAlive) => {
    let list = toggles.get(path);
    if (list === undefined) {
      list = [];
      toggles.set(path, list);
    }
    list.push({ i, alive: isAlive });
  };
  const aliveAt = (path, i) => {
    // state before CU i
    let state = aliveAtStart.has(path);
    const list = toggles.get(path);
    if (list !== undefined) {
      for (const t of list) {
        if (t.i < i) state = t.alive;
        else break;
      }
    }
    return state;
  };

  let firstReplayIdx = -1;
  let frozen = null;
  let frozenAt = -1;
  const events = [];
  const hotAt = new Map(); // directedKey -> Set of CU indices where the pair passed thresholds (fired or limit-cut)
  let replayedCUs = 0;
  let warningTotal = 0;
  let warningCUs = 0;
  let pairSnapshotTotal = 0;
  let pairSnapshots = 0;

  for (let i = 0; i < n; i += 1) {
    const cu = cus[i];
    if (firstReplayIdx === -1 && cu.t >= replayFromSec) firstReplayIdx = i;
    if (firstReplayIdx !== -1) {
      if (frozen === null || i - frozenAt >= refreshEvery) {
        const lo = Math.max(0, i - windowCommits);
        const windowSets = [];
        for (let w = lo; w < i; w += 1) windowSets.push(cus[w].files);
        frozen = computeCouplingPairs(windowSets, coupling);
        frozenAt = i;
        pairSnapshotTotal += frozen.pairs.length;
        pairSnapshots += 1;
      }
      replayedCUs += 1;
      if (fileSets[i].size > 0 && frozen.pairs.length > 0) {
        const candidates = selectMissedCoChanges(frozen.pairs, fileSets[i], {
          ...select,
          presentPaths: alive,
        });
        const selected = candidates.slice(0, selectLimit);
        if (selected.length > 0) {
          warningCUs += 1;
          warningTotal += selected.length;
        }
        for (const c of candidates) {
          const key = directedKey(c.changed, c.untouched);
          let set = hotAt.get(key);
          if (set === undefined) {
            set = new Set();
            hotAt.set(key, set);
          }
          set.add(i);
        }
        for (const s of selected) {
          events.push({
            i,
            t: cu.t,
            sha: cu.h,
            author: cu.a,
            changed: s.changed,
            untouched: s.untouched,
            confidence: s.confidence,
            shared: s.shared,
          });
        }
      }
    }
    // Presence transitions apply AFTER the CU: the firing check sees the tree
    // before the commit; the commit's own deletions already prevent firing
    // because a deleted file appears among the changed paths.
    for (const d of cu.dels ?? []) {
      alive.delete(d);
      recordToggle(d, i, false);
    }
    for (const a of cu.adds ?? []) {
      alive.add(a);
      recordToggle(a, i, true);
    }
  }

  // ---- outcomes -----------------------------------------------------------
  const lastCompleteIdx = n - 1 - K; // events after this lack a full window
  const correctiveWithin = (idx, author, partner) => {
    const hi = Math.min(n - 1, idx + K);
    for (let j = idx + 1; j <= hi; j += 1) {
      if (cus[j].a === author && fileSets[j].has(partner)) return true;
    }
    return false;
  };

  for (const e of events) {
    e.complete = e.i <= lastCompleteIdx;
    e.corrective = correctiveWithin(e.i, e.author, e.untouched);
  }

  // ---- matched controls ---------------------------------------------------
  // For each directed pair with at least one complete event: control commits
  // are CUs in the replay range that changed the same file while the pair was
  // COLD (not even a limit-cut candidate), did not touch the partner, had the
  // partner alive, and have a complete look-ahead. Nearest-in-stream matching
  // without replacement, deterministic (ties resolve to the earlier CU).
  const postings = new Map(); // path -> replay CU indices containing it
  for (let i = firstReplayIdx === -1 ? n : firstReplayIdx; i < n; i += 1) {
    for (const p of fileSets[i]) {
      let list = postings.get(p);
      if (list === undefined) {
        list = [];
        postings.set(p, list);
      }
      list.push(i);
    }
  }

  const byPair = new Map();
  for (const e of events) {
    if (!e.complete) continue;
    const key = directedKey(e.changed, e.untouched);
    let list = byPair.get(key);
    if (list === undefined) {
      list = [];
      byPair.set(key, list);
    }
    list.push(e);
  }

  const controls = [];
  for (const [key, pairEvents] of byPair) {
    const sep = key.indexOf("\0");
    const changed = key.slice(0, sep);
    const untouched = key.slice(sep + 1);
    const hot = hotAt.get(key) ?? new Set();
    const pool = (postings.get(changed) ?? []).filter(
      (j) =>
        j <= lastCompleteIdx &&
        !hot.has(j) &&
        !fileSets[j].has(untouched) &&
        aliveAt(untouched, j),
    );
    const used = new Set();
    for (const e of pairEvents) {
      let best = null;
      for (const j of pool) {
        if (used.has(j)) continue;
        if (best === null || Math.abs(j - e.i) < Math.abs(best - e.i)) best = j;
        // pool is sorted ascending: once past e.i and the distance starts
        // growing, no later j can be closer
        if (best !== null && j > e.i && j - e.i > Math.abs(best - e.i)) break;
      }
      if (best === null) {
        e.control = null;
        continue;
      }
      used.add(best);
      const c = {
        i: best,
        sha: cus[best].h,
        author: cus[best].a,
        changed,
        untouched,
        corrective: correctiveWithin(best, cus[best].a, untouched),
      };
      e.control = best;
      controls.push(c);
    }
  }

  const completeEvents = events.filter((e) => e.complete);
  return {
    events,
    controls,
    noise: {
      replayedCUs,
      warningTotal,
      warningCUs,
      warningsPerCU: replayedCUs === 0 ? null : warningTotal / replayedCUs,
      cuShareWithWarning: replayedCUs === 0 ? null : warningCUs / replayedCUs,
    },
    replay: {
      firstReplayIdx,
      totalCUs: n,
      lastCompleteIdx,
      meanFrozenPairs:
        pairSnapshots === 0 ? null : pairSnapshotTotal / pairSnapshots,
      completeEvents: completeEvents.length,
      matchedControls: controls.length,
      unmatchedEvents: completeEvents.filter((e) => e.control === null).length,
    },
  };
}

/**
 * Precision arithmetic shared by the runner and the fixture.
 *
 * The pre-registered primary metric is over ALL firing points with a complete
 * look-ahead window ("発火点のうち…割合"); the control is measured over the
 * matched sample. The matched-pair view (precision restricted to events that
 * found a control) is reported alongside for symmetry diagnostics.
 */
export function precisionOf(replayResult) {
  const complete = replayResult.events.filter((e) => e.complete);
  const corrective = complete.filter((e) => e.corrective).length;
  const matched = complete.filter((e) => e.control !== null);
  const matchedCorrective = matched.filter((e) => e.corrective).length;
  const controls = replayResult.controls;
  const controlCorrective = controls.filter((c) => c.corrective).length;
  return {
    events: replayResult.events.length,
    completeEvents: complete.length,
    corrective,
    precision: complete.length === 0 ? null : corrective / complete.length,
    matchedEvents: matched.length,
    matchedCorrective,
    matchedPrecision:
      matched.length === 0 ? null : matchedCorrective / matched.length,
    controls: controls.length,
    controlCorrective,
    controlPrecision:
      controls.length === 0 ? null : controlCorrective / controls.length,
  };
}
