import type { FileOwnership, OwnershipResult } from "./ownership.js";

/**
 * Bus Factor / Truck Factor（docs/02-foundations.md §4.3, docs/04-metrics.md §F）。
 * Avelino et al. (ICPC 2016) の Degree-of-Authorship + 貪欲法。
 * 係数は Fritz et al. (ICSE 2010) 由来:
 *
 *   DOA(d,f) = 3.293 + 1.098·FA + 0.164·DL − 0.321·ln(1 + AC)
 *     FA = first authorship (d が f を作成なら 1)
 *     DL = d 自身の f への変更回数
 *     AC = d 以外による f への変更回数
 *   DOA_N(d,f) = DOA(d,f) / max_d' DOA(d',f)
 *   author(d,f) ⇔ DOA_N > 0.75 かつ DOA ≥ 3.293
 *
 * **dowsing 独自: これをパッケージ粒度で計算する**。
 * 既存ツールはリポジトリ全体かファイル単位しか出さないため、
 * 「このパッケージは bus factor 1」という実務的に効く粒度が得られない。
 */

export const DOA_BASE = 3.293;
export const DOA_FIRST_AUTHOR = 1.098;
export const DOA_OWN_CHANGES = 0.164;
export const DOA_OTHER_CHANGES = 0.321;
/** 著者と認める正規化 DOA の閾値 */
export const AUTHORSHIP_THRESHOLD = 0.75;
/** 貪欲法を止めるカバレッジ（これを下回ったら停止） */
export const COVERAGE_THRESHOLD = 0.5;

export function degreeOfAuthorship(
  firstAuthor: boolean,
  ownChanges: number,
  otherChanges: number,
): number {
  return (
    DOA_BASE +
    DOA_FIRST_AUTHOR * (firstAuthor ? 1 : 0) +
    DOA_OWN_CHANGES * ownChanges -
    DOA_OTHER_CHANGES * Math.log(1 + otherChanges)
  );
}

/** ファイルごとの「著者」集合を求める */
export function authorsOfFile(ownership: FileOwnership): Set<string> {
  const scores = new Map<string, number>();
  for (const c of ownership.contributions) {
    const otherChanges = ownership.totalCommits - c.commits;
    scores.set(
      c.email,
      degreeOfAuthorship(c.firstAuthor, c.commits, otherChanges),
    );
  }
  let max = 0;
  for (const score of scores.values()) if (score > max) max = score;
  if (max <= 0) return new Set();

  const authors = new Set<string>();
  for (const [email, score] of scores) {
    if (score / max > AUTHORSHIP_THRESHOLD && score >= DOA_BASE) {
      authors.add(email);
    }
  }
  return authors;
}

export interface BusFactorResult {
  /** バスに轢かれると危険な人数（少ないほど危険） */
  busFactor: number;
  /** 対象ファイル数 */
  files: number;
  /** 除去された順（＝知識を多く持つ順）の開発者 */
  keyDevelopers: { email: string; ownedFiles: number }[];
  /** 全 key developer が抜けたときに著者不在になるファイルの割合 */
  orphanedRatio: number;
}

/**
 * 貪欲法で bus factor を求める。
 * 「ファイル数最大の著者」を順に除去し、著者を持つファイルの割合が
 * 50% を切った時点の除去人数が bus factor。
 */
export function computeBusFactor(ownerships: FileOwnership[]): BusFactorResult {
  const totalFiles = ownerships.length;
  if (totalFiles === 0) {
    return { busFactor: 0, files: 0, keyDevelopers: [], orphanedRatio: 0 };
  }

  // ファイル → 著者集合
  const fileAuthors = ownerships.map((o) => authorsOfFile(o));
  const remaining = new Set<string>();
  for (const authors of fileAuthors) {
    for (const a of authors) remaining.add(a);
  }

  const keyDevelopers: { email: string; ownedFiles: number }[] = [];
  let busFactor = 0;

  const coverage = (): number => {
    let covered = 0;
    for (const authors of fileAuthors) {
      for (const a of authors) {
        if (remaining.has(a)) {
          covered += 1;
          break;
        }
      }
    }
    return covered / totalFiles;
  };

  while (remaining.size > 0) {
    if (coverage() < COVERAGE_THRESHOLD) break;

    // 残っている著者のうち、担当ファイル数が最大の人を除去する
    const counts = new Map<string, number>();
    for (const authors of fileAuthors) {
      for (const a of authors) {
        if (remaining.has(a)) counts.set(a, (counts.get(a) ?? 0) + 1);
      }
    }
    let top: string | null = null;
    let topCount = -1;
    for (const [email, count] of counts) {
      // 同数のときは email 順で決定的にする
      if (
        count > topCount ||
        (count === topCount && top !== null && email < top)
      ) {
        top = email;
        topCount = count;
      }
    }
    if (top === null) break;

    remaining.delete(top);
    keyDevelopers.push({ email: top, ownedFiles: topCount });
    busFactor += 1;
  }

  return {
    busFactor,
    files: totalFiles,
    keyDevelopers,
    orphanedRatio: 1 - coverage(),
  };
}

export interface PackageBusFactor extends BusFactorResult {
  package: string;
}

/** パッケージ単位で bus factor を計算する（dowsing の差別化ポイント） */
export function computePackageBusFactors(
  ownership: OwnershipResult,
  packageOfPath: (path: string) => string | null,
): PackageBusFactor[] {
  const byPackage = new Map<string, FileOwnership[]>();
  for (const [path, fileOwnership] of ownership.files) {
    const pkg = packageOfPath(path);
    if (pkg === null) continue;
    const list = byPackage.get(pkg);
    if (list === undefined) byPackage.set(pkg, [fileOwnership]);
    else list.push(fileOwnership);
  }

  const results: PackageBusFactor[] = [];
  for (const [pkg, files] of byPackage) {
    results.push({ package: pkg, ...computeBusFactor(files) });
  }
  // 危険な順（bus factor 昇順、同数ならファイル数の多い順）
  results.sort((a, b) => a.busFactor - b.busFactor || b.files - a.files);
  return results;
}
