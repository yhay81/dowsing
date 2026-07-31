import type { GitHistory } from "../git/types.js";

/**
 * Temporal / Change Coupling（docs/04-metrics.md §C）。
 *
 *   degree(A,B)      = 2·|A∩B| / (|A|+|B|)          # Tornhill/Code Maat 方式（対称）
 *   confidence(A⇒B)  = |A∩B| / |A|                  # 方向性（オプション）
 *   SOC(A)           = Σ_{B≠A} |A∩B|
 *
 * 巨大 changeset（既定 50 ファイル超）は tangled commit の温床なので共変更計算から除外する
 * （docs/09-pitfalls.md #1）。churn には含めるが coupling には使わない。
 */

export interface CouplingFilters {
  /** 最小リビジョン数: これ未満しか変更されていない要素は無視（既定 5） */
  minRevisions?: number;
  /** 最小共有コミット数（既定 5） */
  minShared?: number;
  /** 最小結合度 0–1（既定 0.3） */
  minDegree?: number;
  /** 巨大 changeset の閾値（既定 50） */
  maxChangesetSize?: number;
  /** 出力する最大ペア数（既定 500。大規模リポジトリでの出力肥大を防ぐ） */
  limit?: number;
}

export interface CouplingPair {
  a: string;
  b: string;
  /** 共有コミット数 |A∩B| */
  shared: number;
  revisionsA: number;
  revisionsB: number;
  /** 対称結合度 0–1 */
  degree: number;
  /** |A∩B| / |A| */
  confidenceAtoB: number;
  /** |A∩B| / |B| */
  confidenceBtoA: number;
}

export interface CouplingResult {
  /** limit で打ち切ったあとのペア。全件が必要なら totalPairs と比べること */
  pairs: CouplingPair[];
  /**
   * フィルタを通過したペアの総数（limit で打ち切る前）。
   * `pairs.length` と一致しないなら結果は上位のみで、それを利用側が示す義務がある。
   * 「500 件見つかった」と「500 件で打ち切った」は全く違う情報なので、
   * 黙って切ると網羅したかのように読めてしまう。
   */
  totalPairs: number;
  /** 要素 → 変更リビジョン数 */
  revisions: Map<string, number>;
  /** Sum of Coupling: 他要素との共変更総数 */
  soc: Map<string, number>;
  /** coupling 計算から除外した巨大 changeset のコミット数 */
  excludedLargeChangesets: number;
  filters: Required<Omit<CouplingFilters, "limit">> & { limit: number };
}

const DEFAULTS = {
  minRevisions: 5,
  minShared: 5,
  minDegree: 0.3,
  maxChangesetSize: 50,
  limit: 500,
};

/**
 * コミット群（各コミットで変更された要素の集合）から共変更を数える。
 * 要素は file パスでも package 名でもよい（両粒度で同じ式を使う）。
 */
function computeCouplingFromChangesets(
  changesets: string[][],
  filters: Required<Omit<CouplingFilters, "limit">> & { limit: number },
  excludedLargeChangesets: number,
): CouplingResult {
  const revisions = new Map<string, number>();
  const sharedCounts = new Map<string, number>();
  const soc = new Map<string, number>();

  for (const raw of changesets) {
    const elements = [...new Set(raw)].sort();
    for (const e of elements) {
      revisions.set(e, (revisions.get(e) ?? 0) + 1);
    }
    for (let i = 0; i < elements.length; i += 1) {
      for (let j = i + 1; j < elements.length; j += 1) {
        const a = elements[i] ?? "";
        const b = elements[j] ?? "";
        const key = `${a}\0${b}`;
        sharedCounts.set(key, (sharedCounts.get(key) ?? 0) + 1);
        soc.set(a, (soc.get(a) ?? 0) + 1);
        soc.set(b, (soc.get(b) ?? 0) + 1);
      }
    }
  }

  const pairs: CouplingPair[] = [];
  for (const [key, shared] of sharedCounts) {
    if (shared < filters.minShared) continue;
    const sep = key.indexOf("\0");
    const a = key.slice(0, sep);
    const b = key.slice(sep + 1);
    const revA = revisions.get(a) ?? 0;
    const revB = revisions.get(b) ?? 0;
    if (revA < filters.minRevisions || revB < filters.minRevisions) continue;
    const degree = (2 * shared) / (revA + revB);
    if (degree < filters.minDegree) continue;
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
    pairs: pairs.slice(0, filters.limit),
    totalPairs: pairs.length,
    revisions,
    soc,
    excludedLargeChangesets,
    filters,
  };
}

function resolveFilters(
  filters: CouplingFilters,
): Required<Omit<CouplingFilters, "limit">> & { limit: number } {
  return {
    minRevisions: filters.minRevisions ?? DEFAULTS.minRevisions,
    minShared: filters.minShared ?? DEFAULTS.minShared,
    minDegree: filters.minDegree ?? DEFAULTS.minDegree,
    maxChangesetSize: filters.maxChangesetSize ?? DEFAULTS.maxChangesetSize,
    limit: filters.limit ?? DEFAULTS.limit,
  };
}

/** file 粒度の change coupling */
export function computeFileCoupling(
  history: GitHistory,
  filters: CouplingFilters = {},
): CouplingResult {
  const resolved = resolveFilters(filters);
  const changesets: string[][] = [];
  let excluded = 0;
  for (const commit of history.commits) {
    const paths = commit.files.map((f) => f.path);
    if (paths.length > resolved.maxChangesetSize) {
      excluded += 1;
      continue;
    }
    // 単独変更のコミットも渡す。degree の分母 |A|+|B| は
    // 「A / B が変更された全リビジョン数」なので、これを落とすと degree が過大評価される
    // （ペアの数え上げは要素が 2 未満なら自然にスキップされる）。
    if (paths.length >= 1) changesets.push(paths);
  }
  return computeCouplingFromChangesets(changesets, resolved, excluded);
}

/**
 * package 粒度の change coupling（dowsing の差別化: CodeScene はフォルダしか見ない）。
 * @param packageOfPath ファイルパス → パッケージ名の解決関数
 */
export function computePackageCoupling(
  history: GitHistory,
  packageOfPath: (path: string) => string | null,
  filters: CouplingFilters = {},
): CouplingResult {
  const resolved = resolveFilters(filters);
  const changesets: string[][] = [];
  let excluded = 0;
  for (const commit of history.commits) {
    if (commit.files.length > resolved.maxChangesetSize) {
      excluded += 1;
      continue;
    }
    const packages = new Set<string>();
    for (const file of commit.files) {
      const pkg = packageOfPath(file.path);
      if (pkg !== null) packages.add(pkg);
    }
    // file 粒度と同じ理由で単独パッケージのコミットも渡す（degree の分母のため）
    if (packages.size >= 1) changesets.push([...packages]);
  }
  return computeCouplingFromChangesets(changesets, resolved, excluded);
}
