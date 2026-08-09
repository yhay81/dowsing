import type { GitCommit } from "../git/types.js";
import { computeFileCoupling } from "../metrics/coupling.js";
import {
  selectMissedFileCoChanges,
  type CoChangeWarningOptions,
} from "./diff.js";

/**
 * co-change 警告の per-repo バックテスト（docs/12 の帰結を機能にしたもの）。
 *
 * 事前登録研究は 8 つの OSS リポジトリの**中央値**で不合格だった（比 1.26、
 * docs/12 実走記録）が、リポジトリ間の異質性は大きかった — vue 3.45 倍、
 * nest 3.14 倍に対し vite 0.68 倍。「OSS 中央値で負けた」は「あなたの
 * リポジトリで無価値」を意味しない。だからオプトインの判断材料として、
 * **このリポジトリ自身の履歴**で警告の precision を測ってから決められるように
 * する。研究と同じ骨格（発火点の遡及再生・同一作者の追補編集・cold 対照）を、
 * 出荷している選定ロジックそのもの（selectMissedFileCoChanges）で駆動する。
 *
 * 研究からの簡略化（すべて意図的・結果の読みに影響する順で明記）:
 * - 相手ファイルの生存判定を行わない（研究は行った）。削除済みの相手への
 *   発火は追補が起き得ないため、precision を**下げる**方向のバイアス。
 * - 対照は「同じファイルを触ったがそのペアが cold だった最近傍 CU」の
 *   非復元マッチ（研究と同型の簡略版）。
 * - 追補は同一作者（メール）のみ（研究の実装と同じ）。
 */

export interface BacktestOptions {
  /** 追補を探す先読み幅（CU）。既定 20 — 研究と同じ */
  followUp?: number;
  /** ペア集合の再計算間隔（CU）。既定 25 — 研究と同じ凍結近似 */
  refreshEvery?: number;
  /** 発火判定に使うスライディング窓（CU）。既定 1000 — 出荷既定 */
  windowCommits?: number;
  /** 再生する CU 数（履歴の末尾から）。既定 1000 */
  replayCommits?: number;
  /** 警告の選定閾値。既定は出荷既定（confidence 0.75 / shared 8） */
  coChange?: CoChangeWarningOptions;
  ignorePairs?: readonly (readonly [string, string])[];
}

export interface BacktestResult {
  totalCommits: number;
  replayed: number;
  /** 発火点（CU × ペア）の数 */
  firePoints: number;
  /** うち、K CU 以内に同一作者が相手ファイルを編集した数 */
  hits: number;
  precision: number | null;
  controlPoints: number;
  controlHits: number;
  controlPrecision: number | null;
  /** precision / controlPrecision。どちらかが欠けると null */
  ratio: number | null;
  warningsPerCU: number;
  /**
   * 判定はヒューリスティック（事前登録ではない）:
   * strong = 研究の合格線を単独リポジトリで満たす（比 ≥ 2 かつ precision ≥ 0.4）、
   * weak = 発火 20 件以上あるが満たさない、insufficient = 発火 20 件未満。
   */
  verdict: "strong" | "weak" | "insufficient";
}

interface FirePoint {
  index: number;
  changed: string;
  partner: string;
  authorEmail: string;
}

/** 純関数のバックテスト本体。commits は**古い順**で渡す */
export function runBacktest(
  commitsOldestFirst: readonly GitCommit[],
  options: BacktestOptions = {},
): BacktestResult {
  const K = options.followUp ?? 20;
  const refreshEvery = options.refreshEvery ?? 25;
  const windowCommits = options.windowCommits ?? 1000;
  const commits = commitsOldestFirst;
  const n = commits.length;
  const replayStart = Math.max(
    // 窓が育つ前の発火はノイズなので、最低でも窓の 1/4 は温めてから再生する
    Math.min(Math.floor(windowCommits / 4), Math.floor(n / 2)),
    n - (options.replayCommits ?? 1000),
  );

  let pairs: ReturnType<typeof computeFileCoupling>["pairs"] = [];
  let lastRefresh = -1;

  const firePoints: FirePoint[] = [];
  // ペアが cold だった「同じファイルを触った CU」を対照候補として記録する
  const coldTouches = new Map<string, number[]>(); // path → indexes
  const fireKeys = new Set<string>(); // `${index}\0${path}` — 対照から発火 CU を除く

  for (let i = replayStart; i < n; i += 1) {
    if (lastRefresh < 0 || i - lastRefresh >= refreshEvery) {
      const window = commits.slice(Math.max(0, i - windowCommits), i);
      pairs = computeFileCoupling({
        commits: [...window].reverse(),
        exclusions: {
          merges: 0,
          bots: 0,
          formatOnly: 0,
          ignoreRevs: 0,
          largeChangesets: 0,
        },
        shallow: false,
        since: null,
        until: null,
        windowCommits,
      }).pairs;
      lastRefresh = i;
    }
    const commit = commits[i];
    if (commit === undefined || commit.isLarge) continue;
    const changedPaths = new Set(commit.files.map((f) => f.path));
    const selected = selectMissedFileCoChanges(
      pairs,
      changedPaths,
      options.ignorePairs ?? [],
      options.coChange ?? {},
    );
    for (const warning of selected) {
      firePoints.push({
        index: i,
        changed: warning.changed,
        partner: warning.untouched,
        authorEmail: commit.authorEmail,
      });
      fireKeys.add(`${String(i)}\0${warning.changed}`);
    }
    // 対照候補: このコミットが触った各ファイルについて、そのファイルを含む
    // 発火が無かったなら cold touch として記録
    for (const path of changedPaths) {
      if (selected.some((w) => w.changed === path)) continue;
      let list = coldTouches.get(path);
      if (list === undefined) coldTouches.set(path, (list = []));
      list.push(i);
    }
  }

  const partnerEditedWithin = (
    from: number,
    partner: string,
    author: string,
  ): boolean => {
    for (let j = from + 1; j <= Math.min(n - 1, from + K); j += 1) {
      const c = commits[j];
      if (c === undefined) continue;
      if (c.authorEmail !== author) continue;
      if (c.files.some((f) => f.path === partner)) return true;
    }
    return false;
  };

  let hits = 0;
  let controlPoints = 0;
  let controlHits = 0;
  const usedControls = new Set<string>();

  for (const fire of firePoints) {
    if (partnerEditedWithin(fire.index, fire.partner, fire.authorEmail))
      hits += 1;

    // 最近傍の cold touch を非復元でマッチ（相手を触っていない CU に限る）
    const candidates = coldTouches.get(fire.changed) ?? [];
    let best: number | null = null;
    for (const j of candidates) {
      const key = `${String(j)}\0${fire.changed}`;
      if (usedControls.has(key)) continue;
      const c = commits[j];
      if (c === undefined) continue;
      if (c.files.some((f) => f.path === fire.partner)) continue;
      if (
        best === null ||
        Math.abs(j - fire.index) < Math.abs(best - fire.index)
      )
        best = j;
    }
    if (best !== null) {
      usedControls.add(`${String(best)}\0${fire.changed}`);
      controlPoints += 1;
      const c = commits[best];
      if (
        c !== undefined &&
        partnerEditedWithin(best, fire.partner, c.authorEmail)
      )
        controlHits += 1;
    }
  }

  const replayed = n - replayStart;
  const precision = firePoints.length === 0 ? null : hits / firePoints.length;
  const controlPrecision =
    controlPoints === 0 ? null : controlHits / controlPoints;
  const ratio =
    precision === null || controlPrecision === null || controlPrecision === 0
      ? null
      : precision / controlPrecision;

  let verdict: BacktestResult["verdict"];
  if (firePoints.length < 20) verdict = "insufficient";
  else if (ratio !== null && ratio >= 2 && (precision ?? 0) >= 0.4)
    verdict = "strong";
  else verdict = "weak";

  return {
    totalCommits: n,
    replayed,
    firePoints: firePoints.length,
    hits,
    precision,
    controlPoints,
    controlHits,
    controlPrecision,
    ratio,
    warningsPerCU: replayed === 0 ? 0 : firePoints.length / replayed,
    verdict,
  };
}
