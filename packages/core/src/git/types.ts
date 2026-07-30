/** git 履歴収集の型定義。docs/09-pitfalls.md の対策を型として明示する。 */

export interface GitFileChange {
  /** リネーム追跡後の正規化パス（現在のパス基準）。リポジトリルート相対・posix */
  path: string;
  /** リネーム前の元パス（このコミットがリネームを含む場合） */
  renamedFrom?: string;
  /** 追加行数。バイナリは null */
  added: number | null;
  /** 削除行数。バイナリは null */
  deleted: number | null;
}

export interface GitCommit {
  hash: string;
  /** ISO 8601（%aI） */
  date: string;
  /** .mailmap 適用済み（%aN） */
  authorName: string;
  /** .mailmap 適用済み（%aE） */
  authorEmail: string;
  subject: string;
  files: GitFileChange[];
  /** bot 判定（除外対象だがカウントのため保持） */
  isBot: boolean;
  /** 空白/フォーマットのみ（除外対象） */
  isFormatOnly: boolean;
  /** .git-blame-ignore-revs 記載（除外対象） */
  isIgnored: boolean;
  /** 50 ファイル超の巨大 changeset（coupling 計算から除外。churn には含める） */
  isLarge: boolean;
}

/** 透明性原則: すべての除外・補正を件数として出力する */
export interface GitExclusionStats {
  merges: number;
  bots: number;
  formatOnly: number;
  ignoreRevs: number;
  /** 除外ではなくマーキング（coupling でのみ除外） */
  largeChangesets: number;
}

export interface GitHistory {
  /** 除外（bot / format-only / ignore-revs）を取り除いた後のコミット。新しい順 */
  commits: GitCommit[];
  exclusions: GitExclusionStats;
  /** shallow clone なら精度低下を警告する */
  shallow: boolean;
  since: string;
  until: string | null;
}

export interface CollectGitHistoryOptions {
  /** git が解釈できる日付表現。既定 "12 months ago" */
  since?: string;
  until?: string;
  /** -w diff の追加パスで空白のみコミットを検出する（既定 true） */
  detectFormatOnly?: boolean;
  /** 巨大 changeset の閾値（既定 50） */
  maxChangesetSize?: number;
}
