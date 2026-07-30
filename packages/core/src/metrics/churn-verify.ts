import { compareStructure, type StructuralVerdict } from "../ast/structure.js";
import { listRevisionsForFile, showFileAtRevision } from "../git/show.js";

/**
 * churn の検証（docs/00-vision.md 賭け 1「偽 churn の除外」）。
 *
 * git の行 diff は意味の変化を判定できないため、リネームや整形が churn を
 * 膨らませ hotspot ランキングを歪める。ここでは対象ファイルの各リビジョンで
 * AST を比較し、「実質的な変更」のコミット数を数え直す。
 *
 * 全ファイルに適用すると `git show` の回数が膨大になるため、
 * hotspot 上位など**候補を絞って**呼び出す前提の API にしている。
 */

export interface ChurnVerification {
  path: string;
  /** 行 diff ベースのコミット数（従来の churn） */
  rawCommits: number;
  /** AST 上で意味が変わったコミット数 */
  effectiveCommits: number;
  /** 判定の内訳 */
  breakdown: Record<StructuralVerdict, number>;
  /** effectiveCommits / rawCommits。1 に近いほど churn は「本物」 */
  effectiveRatio: number;
}

export interface VerifyChurnOptions {
  since?: string;
  /** 1 ファイルあたり遡る最大リビジョン数（既定 40） */
  maxRevisions?: number;
  /** 同時に走らせる git show の数（既定 8） */
  concurrency?: number;
}

async function verifyOne(
  root: string,
  path: string,
  options: VerifyChurnOptions,
): Promise<ChurnVerification> {
  const maxRevisions = options.maxRevisions ?? 40;
  const revisions = await listRevisionsForFile(root, path, {
    ...(options.since !== undefined ? { since: options.since } : {}),
    limit: maxRevisions,
  });

  const breakdown: Record<StructuralVerdict, number> = {
    changed: 0,
    "rename-only": 0,
    "format-only": 0,
    identical: 0,
    unknown: 0,
  };

  if (revisions.length < 2) {
    return {
      path,
      rawCommits: revisions.length,
      effectiveCommits: revisions.length,
      breakdown,
      effectiveRatio: 1,
    };
  }

  // 新しい順に並んでいるので、隣接ペア (rev[i], rev[i+1]) を after/before として比較する
  const contents = await Promise.all(
    revisions.map((rev) => showFileAtRevision(root, rev, path)),
  );

  for (let i = 0; i < contents.length - 1; i += 1) {
    const after = contents[i] ?? null;
    const before = contents[i + 1] ?? null;
    if (after === null || before === null) {
      // 追加・削除・リネーム跨ぎは実変更として扱う（安全側）
      breakdown.changed += 1;
      continue;
    }
    breakdown[compareStructure(path, before, after)] += 1;
  }

  // unknown は判定不能なので実変更に数える（偽陰性を避ける）
  const effective = breakdown.changed + breakdown.unknown;
  const compared = contents.length - 1;
  return {
    path,
    rawCommits: revisions.length,
    // 最古のリビジョン（比較相手がない）は実変更として残す
    effectiveCommits: effective + 1,
    breakdown,
    effectiveRatio: compared === 0 ? 1 : (effective + 1) / revisions.length,
  };
}

/** 複数ファイルの churn を並行して検証する */
export async function verifyChurn(
  root: string,
  paths: string[],
  options: VerifyChurnOptions = {},
): Promise<Map<string, ChurnVerification>> {
  const concurrency = options.concurrency ?? 8;
  const results = new Map<string, ChurnVerification>();
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < paths.length) {
      const index = cursor;
      cursor += 1;
      const path = paths[index];
      if (path === undefined) continue;
      results.set(path, await verifyOne(root, path, options));
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, paths.length) }, worker),
  );
  return results;
}
