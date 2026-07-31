import type { GitHistory } from "../git/types.js";

/**
 * Ownership / Knowledge（docs/04-metrics.md §F）。
 *
 * 前提: `.mailmap` 正規化と bot 除外を**先に**行っていること
 * （docs/09-pitfalls.md #6/#7）。同一人物が複数 ID を持つと
 * bus factor を過大評価する。collectGitHistory がこれを済ませている。
 */

export interface AuthorContribution {
  /** mailmap 適用後の canonical email */
  email: string;
  name: string;
  /** このファイルへの変更コミット数 */
  commits: number;
  /** 追加行数（main developer 判定に使う: blame の shallow ownership を避ける） */
  addedLines: number;
  /** このファイルを最初に作った人か */
  firstAuthor: boolean;
}

export interface FileOwnership {
  path: string;
  totalCommits: number;
  contributions: AuthorContribution[];
  /** 追加行数が最大の開発者（deep history ベース） */
  mainDeveloper: string | null;
  /** main developer の commit 比率 */
  mainDeveloperShare: number;
  /** ownership < 5% の貢献者数（欠陥との相関が最も強い指標） */
  minorContributors: number;
}

export interface AuthorSummary {
  email: string;
  name: string;
  commits: number;
  addedLines: number;
  /** main developer を務めるファイル数 */
  ownedFiles: number;
}

export interface OwnershipResult {
  files: Map<string, FileOwnership>;
  authors: Map<string, AuthorSummary>;
}

/** minor contributor の閾値（Bird et al.）。設定可能にする余地を残す */
export const MINOR_CONTRIBUTOR_THRESHOLD = 0.05;

export function computeOwnership(history: GitHistory): OwnershipResult {
  interface Acc {
    commits: number;
    addedLines: number;
    name: string;
    firstAuthor: boolean;
  }
  const byFile = new Map<string, Map<string, Acc>>();
  const authors = new Map<string, AuthorSummary>();

  // history.commits は新しい順。first authorship は最も古いコミットで決まるので
  // 逆順（古い順）に走査する。
  for (const commit of [...history.commits].reverse()) {
    const seen = new Set<string>();
    for (const file of commit.files) {
      if (seen.has(file.path)) continue;
      seen.add(file.path);

      let perAuthor = byFile.get(file.path);
      if (perAuthor === undefined) {
        perAuthor = new Map<string, Acc>();
        byFile.set(file.path, perAuthor);
      }
      let acc = perAuthor.get(commit.authorEmail);
      if (acc === undefined) {
        acc = {
          commits: 0,
          addedLines: 0,
          name: commit.authorName,
          // このファイルに対する最初のコミットの著者を first author とする
          firstAuthor: perAuthor.size === 0,
        };
        perAuthor.set(commit.authorEmail, acc);
      }
      acc.commits += 1;
      acc.addedLines += file.added ?? 0;

      let summary = authors.get(commit.authorEmail);
      if (summary === undefined) {
        summary = {
          email: commit.authorEmail,
          name: commit.authorName,
          commits: 0,
          addedLines: 0,
          ownedFiles: 0,
        };
        authors.set(commit.authorEmail, summary);
      }
      summary.commits += 1;
      summary.addedLines += file.added ?? 0;
    }
  }

  const files = new Map<string, FileOwnership>();
  for (const [path, perAuthor] of byFile) {
    const contributions: AuthorContribution[] = [...perAuthor].map(
      ([email, acc]) => ({
        email,
        name: acc.name,
        commits: acc.commits,
        addedLines: acc.addedLines,
        firstAuthor: acc.firstAuthor,
      }),
    );
    const totalCommits = contributions.reduce((sum, c) => sum + c.commits, 0);

    // main developer は追加行数ベース（docs/04-metrics.md §F）。
    // 同数なら commit 数、それも同数なら email 順で決定的にする。
    contributions.sort(
      (a, b) =>
        b.addedLines - a.addedLines ||
        b.commits - a.commits ||
        a.email.localeCompare(b.email),
    );
    const main = contributions[0] ?? null;
    const minorContributors = contributions.filter(
      (c) => c.commits / totalCommits < MINOR_CONTRIBUTOR_THRESHOLD,
    ).length;

    if (main !== null) {
      const summary = authors.get(main.email);
      if (summary !== undefined) summary.ownedFiles += 1;
    }

    files.set(path, {
      path,
      totalCommits,
      contributions,
      mainDeveloper: main?.email ?? null,
      mainDeveloperShare: main === null ? 0 : main.commits / totalCommits,
      minorContributors,
    });
  }

  return { files, authors };
}
