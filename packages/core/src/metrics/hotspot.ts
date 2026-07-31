import type { ScannedFile } from "../ast/scan.js";
import type { FileChurn } from "./churn.js";

/**
 * Hotspot（docs/04-metrics.md §B）:
 *   hotspot_score(f) = normalize(change_frequency) × normalize(complexity)
 * normalize はランク正規化（パーセンタイル）を既定とし、min-max も内訳として保持する。
 */

export type ComplexityProxy = "loc" | "cyclomatic" | "cognitive";

export interface HotspotComponents {
  /** 生値: 期間内のコミット数 */
  changeFrequency: number;
  /** 生値: 選択した複雑度プロキシ */
  complexity: number;
  /** ランク正規化 (0,1] */
  frequencyRank: number;
  complexityRank: number;
  /** min-max 正規化 [0,1] */
  frequencyMinmax: number;
  complexityMinmax: number;
}

export interface FileHotspot {
  path: string;
  package: string | null;
  score: number;
  components: HotspotComponents;
}

export interface PackageHotspot {
  package: string;
  files: number;
  loc: number;
  /** パッケージ内ファイルを触ったコミット数の合計（重複コミットは複数ファイルで重複計上） */
  churnCommits: number;
  /** Σ file score */
  hotspotSum: number;
  /** LoC 重み付き平均 score */
  hotspotLocWeighted: number;
}

function complexityOf(file: ScannedFile, proxy: ComplexityProxy): number {
  if (proxy === "cyclomatic") return file.cyclomatic.total;
  if (proxy === "cognitive") return file.cognitive.total;
  return file.loc;
}

/** 値 → パーセンタイルランク (0,1]。同値は同ランク（<= の割合） */
function rankNormalizer(values: number[]): (v: number) => number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  return (v: number): number => {
    if (n === 0) return 0;
    // upper bound: v 以下の個数
    let low = 0;
    let high = n;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((sorted[mid] ?? 0) <= v) low = mid + 1;
      else high = mid;
    }
    return low / n;
  };
}

function minmaxNormalizer(values: number[]): (v: number) => number {
  // Math.min(...values) は要素数が多いとスタックオーバーフローするためループで求める
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || max === min) return () => 0;
  return (v: number): number => (v - min) / (max - min);
}

export function computeHotspots(
  files: ScannedFile[],
  churn: Map<string, FileChurn>,
  proxy: ComplexityProxy = "loc",
): FileHotspot[] {
  const frequencies = files.map((f) => churn.get(f.path)?.commits ?? 0);
  const complexities = files.map((f) => complexityOf(f, proxy));
  const freqRank = rankNormalizer(frequencies);
  const cxRank = rankNormalizer(complexities);
  const freqMinmax = minmaxNormalizer(frequencies);
  const cxMinmax = minmaxNormalizer(complexities);

  const hotspots = files.map((file, i): FileHotspot => {
    const changeFrequency = frequencies[i] ?? 0;
    const complexity = complexities[i] ?? 0;
    // 変更が一度もないファイルの score は 0（「複雑だが触らない」は ROI が低い）
    const frequencyRank = changeFrequency === 0 ? 0 : freqRank(changeFrequency);
    return {
      path: file.path,
      package: file.package,
      score: frequencyRank * cxRank(complexity),
      components: {
        changeFrequency,
        complexity,
        frequencyRank,
        complexityRank: cxRank(complexity),
        frequencyMinmax: freqMinmax(changeFrequency),
        complexityMinmax: cxMinmax(complexity),
      },
    };
  });
  hotspots.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return hotspots;
}

/** file → package 集約（Σ と LoC 重み平均の両方。docs/04-metrics.md §B） */
export function aggregateHotspotsByPackage(
  files: ScannedFile[],
  hotspots: FileHotspot[],
  churn: Map<string, FileChurn>,
): PackageHotspot[] {
  const scoreByPath = new Map(hotspots.map((h) => [h.path, h.score]));
  const byPackage = new Map<
    string,
    {
      files: number;
      loc: number;
      churnCommits: number;
      sum: number;
      weighted: number;
    }
  >();
  for (const file of files) {
    if (file.package === null) continue;
    let entry = byPackage.get(file.package);
    if (entry === undefined) {
      entry = { files: 0, loc: 0, churnCommits: 0, sum: 0, weighted: 0 };
      byPackage.set(file.package, entry);
    }
    const score = scoreByPath.get(file.path) ?? 0;
    entry.files += 1;
    entry.loc += file.loc;
    entry.churnCommits += churn.get(file.path)?.commits ?? 0;
    entry.sum += score;
    entry.weighted += score * file.loc;
  }
  const result: PackageHotspot[] = [];
  for (const [name, e] of byPackage) {
    result.push({
      package: name,
      files: e.files,
      loc: e.loc,
      churnCommits: e.churnCommits,
      hotspotSum: e.sum,
      hotspotLocWeighted: e.loc > 0 ? e.weighted / e.loc : 0,
    });
  }
  result.sort((a, b) => b.hotspotSum - a.hotspotSum);
  return result;
}
