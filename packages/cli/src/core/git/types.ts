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
  /** カレンダーモードの下限。既定の固有時間モードでは null */
  since: string | null;
  until: string | null;
  /**
   * 固有時間モードの窓幅（対象とする変更単位数の上限）。カレンダーモードでは
   * null。絶対時間はリポジトリ間で比較できないため、既定の窓は「直近 N 変更
   * 単位」で切る（docs/04-metrics.md §B-2）。
   */
  windowCommits: number | null;
}

export interface CollectGitHistoryOptions {
  /**
   * git が解釈できる日付表現。since / until のどちらかを指定すると
   * カレンダーモードになる（過去時点の評価・タイムトラベル用）。
   * 未指定なら固有時間モード（直近 maxCommits 変更単位）。
   */
  since?: string;
  until?: string;
  /** 固有時間モードの窓幅。既定 1000 変更単位 */
  maxCommits?: number;
  /** -w diff の追加パスで空白のみコミットを検出する（既定 true） */
  detectFormatOnly?: boolean;
  /** 巨大 changeset の閾値（既定 50） */
  maxChangesetSize?: number;
}
