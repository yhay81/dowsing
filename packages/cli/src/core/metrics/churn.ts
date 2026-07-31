import type { GitHistory } from "../git/types.js";

export interface FileChurn {
  path: string;
  /** 期間内にこのファイルを変更したコミット数（除外適用後） */
  commits: number;
  /** ユニーク author 数（mailmap 適用後の email 基準） */
  authors: number;
  addedLines: number;
  deletedLines: number;
  /** 期間内で最初に観測されたコミット日時（ISO） */
  firstSeen: string;
  /** 最終変更日時（ISO） */
  lastChanged: string;
}

/** コミット履歴からファイル粒度の churn を集計する（docs/04-metrics.md §B の change_frequency） */
export function computeChurn(history: GitHistory): Map<string, FileChurn> {
  const byPath = new Map<string, FileChurn & { authorSet: Set<string> }>();
  // history.commits は新しい順
  for (const commit of history.commits) {
    const seenInCommit = new Set<string>();
    for (const file of commit.files) {
      if (seenInCommit.has(file.path)) continue; // リネーム統合で同一コミット内に重複しうる
      seenInCommit.add(file.path);
      let entry = byPath.get(file.path);
      if (entry === undefined) {
        entry = {
          path: file.path,
          commits: 0,
          authors: 0,
          addedLines: 0,
          deletedLines: 0,
          firstSeen: commit.date,
          lastChanged: commit.date,
          authorSet: new Set<string>(),
        };
        byPath.set(file.path, entry);
      }
      entry.commits += 1;
      entry.addedLines += file.added ?? 0;
      entry.deletedLines += file.deleted ?? 0;
      entry.authorSet.add(commit.authorEmail);
      // 新しい順に走査しているので、最初に見た日時が lastChanged、最後に見た日時が firstSeen
      entry.firstSeen = commit.date;
    }
  }
  const result = new Map<string, FileChurn>();
  for (const [path, entry] of byPath) {
    const { authorSet, ...rest } = entry;
    result.set(path, { ...rest, authors: authorSet.size });
  }
  return result;
}
