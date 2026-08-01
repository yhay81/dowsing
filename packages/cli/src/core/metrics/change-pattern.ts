import type { GitHistory } from "../git/types.js";

/**
 * Decomposed change-pattern metrics (docs/04-metrics.md §B-2).
 *
 * Design rule: every number here is a plain count, share, or median that a
 * consumer — an AI agent first of all — can judge independently. There is no
 * composite score and no weighting; combining these is the consumer's job.
 * The decision-value study (docs/11, addendum) showed that multiplying
 * factors into one ranking adds nothing over its own inputs; decomposition
 * is the response.
 *
 * All metrics are computed from the same excluded-commit set as churn
 * (bots / format-only / ignore-revs already removed from GitHistory).
 * Co-change metrics additionally skip large changesets, mirroring the
 * coupling policy (docs/09-pitfalls.md #1: tangled commits are noise);
 * how much was skipped is reported per file as `largeCommitShare`.
 */

export interface FileChangePattern {
  path: string;
  /**
   * Of the analysis window's commit sequence split into `decileCount`
   * equal-count slices, the number of slices containing at least one commit
   * to this file. Time is measured in the repository's own clock — commits,
   * not calendar units — so repositories of different speeds compare
   * (docs/04-metrics.md §B-2: absolute intervals are not comparable across
   * repositories). 10/10 = the file keeps being changed throughout the
   * window; 1-2/10 with many commits = a burst.
   */
  activeDeciles: number;
  /**
   * Qualifying change units that have landed since this file's last change
   * (0 = touched by the newest commit in the window). The intrinsic
   * replacement for "recently touched": it grows as the repository moves on,
   * not as the calendar does — after a refactor lands, this counts how much
   * work has flowed past without the file being reopened.
   */
  recencyIndex: number;
  /**
   * Median number of OTHER files changed by the same commit, over the file's
   * non-large commits. Judge against `repoCoChangedFilesMedian` (typically
   * 1): a file whose median change drags in many others forces shotgun
   * edits. null when every commit touching the file was large.
   */
  coChangedFilesMedian: number | null;
  /** Distinct other packages seen among co-changed files (non-large commits). */
  partnerPackages: number;
  /**
   * Share of the file's non-large commits that also touched at least one
   * file in another package. null when every commit was large.
   */
  crossPackageShare: number | null;
  /** Share of the file's commits that were large changesets (excluded above). */
  largeCommitShare: number;
  /** Qualifying commits touching the file (= churn.commits). */
  commits: number;
}

/** Repository-level context the per-file numbers are judged against. */
export interface ChangePatternContext {
  /**
   * Number of equal-count slices the window's commit sequence was split into:
   * min(10, qualifying commits). Below 10 the repository has fewer commits
   * than slices — thin evidence, visible by construction.
   */
  decileCount: number;
  /** Median co-changed file count across all non-large commits. */
  repoCoChangedFilesMedian: number;
  /** Qualifying commits in the window. */
  commits: number;
  /** Commits marked as large changesets (excluded from co-change medians). */
  largeChangesets: number;
}

export interface ChangePatternResult {
  files: Map<string, FileChangePattern>;
  context: ChangePatternContext;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const hi = sorted[mid] ?? 0;
  if (sorted.length % 2 === 1) return hi;
  return ((sorted[mid - 1] ?? 0) + hi) / 2;
}

interface Accumulator {
  deciles: Set<number>;
  lastIdx: number;
  coCounts: number[];
  partners: Set<string>;
  crossed: number;
  large: number;
  commits: number;
}

/**
 * Compute per-file change patterns.
 *
 * `resolvePackage` maps a repo-relative path to its package name (null for
 * files outside any package); pass `(p) => packageOf(workspace, p)`.
 */
export function computeChangePattern(
  history: GitHistory,
  resolvePackage: (path: string) => string | null,
): ChangePatternResult {
  const byPath = new Map<string, Accumulator>();
  const repoCoCounts: number[] = [];
  let largeChangesets = 0;

  const pkgCache = new Map<string, string>();
  const pkgOf = (path: string): string => {
    let pkg = pkgCache.get(path);
    if (pkg === undefined) {
      pkg = resolvePackage(path) ?? "(root)";
      pkgCache.set(path, pkg);
    }
    return pkg;
  };

  // Repository-intrinsic time: position in the window's commit sequence,
  // not the calendar. history.commits is newest-first; chronological index
  // idx runs oldest -> newest, and decile(idx) = floor(idx * B / N) splits
  // the sequence into B equal-count slices.
  const total = history.commits.length;
  const decileCount = Math.min(10, total);
  const decileOfIdx = (idx: number): number =>
    total === 0 ? 0 : Math.floor((idx * decileCount) / total);

  for (const [i, commit] of history.commits.entries()) {
    const idx = total - 1 - i;
    const decile = decileOfIdx(idx);
    // Renames can list the same normalized path twice; dedupe like churn does.
    const paths = [...new Set(commit.files.map((f) => f.path))];
    if (commit.isLarge) largeChangesets += 1;
    else repoCoCounts.push(paths.length - 1);

    for (const path of paths) {
      let acc = byPath.get(path);
      if (acc === undefined) {
        acc = {
          deciles: new Set(),
          lastIdx: -1,
          coCounts: [],
          partners: new Set(),
          crossed: 0,
          large: 0,
          commits: 0,
        };
        byPath.set(path, acc);
      }
      acc.commits += 1;
      acc.deciles.add(decile);
      if (idx > acc.lastIdx) acc.lastIdx = idx;
      if (commit.isLarge) {
        acc.large += 1;
        continue;
      }
      acc.coCounts.push(paths.length - 1);
      const ownPkg = pkgOf(path);
      let crossed = false;
      for (const other of paths) {
        if (other === path) continue;
        const otherPkg = pkgOf(other);
        if (otherPkg !== ownPkg) {
          crossed = true;
          acc.partners.add(otherPkg);
        }
      }
      if (crossed) acc.crossed += 1;
    }
  }

  const files = new Map<string, FileChangePattern>();
  for (const [path, acc] of byPath) {
    const nonLarge = acc.commits - acc.large;
    files.set(path, {
      path,
      activeDeciles: acc.deciles.size,
      recencyIndex: total - 1 - acc.lastIdx,
      coChangedFilesMedian: nonLarge === 0 ? null : median(acc.coCounts),
      partnerPackages: acc.partners.size,
      crossPackageShare: nonLarge === 0 ? null : acc.crossed / nonLarge,
      largeCommitShare: acc.commits === 0 ? 0 : acc.large / acc.commits,
      commits: acc.commits,
    });
  }

  return {
    files,
    context: {
      decileCount,
      repoCoChangedFilesMedian:
        repoCoCounts.length === 0 ? 0 : median(repoCoCounts),
      commits: history.commits.length,
      largeChangesets,
    },
  };
}
