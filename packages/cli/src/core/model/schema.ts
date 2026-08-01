import { z } from "zod";

/**
 * dowsing.json の正規スキーマ。
 * docs/05-architecture.md のデータモデルを段階的に実装する。
 * Phase 1: meta + workspace + git + files + packages(hotspot)。
 * 後方互換のため schemaVersion を持つ（0 のあいだは互換保証なし）。
 */
export const SCHEMA_VERSION = 0;

export const workspacePackageSchema = z.object({
  name: z.string(),
  relDir: z.string(),
  version: z.string().nullable(),
  private: z.boolean(),
  hasTsconfig: z.boolean(),
});

export const workspaceSchema = z.object({
  manager: z.enum(["pnpm", "bun", "npm-or-yarn", "single-package"]),
  tools: z.object({
    turborepo: z.boolean(),
    nx: z.boolean(),
    vitePlus: z.boolean(),
  }),
  packages: z.array(workspacePackageSchema),
});

/** 透明性原則: 除外・補正の件数をすべて出力に含める（docs/09-pitfalls.md） */
export const gitMetaSchema = z.object({
  /** カレンダーモードの下限。固有時間モード（既定）では null */
  since: z.string().nullable(),
  until: z.string().nullable(),
  /** 固有時間モードの窓幅（変更単位数）。カレンダーモードでは null */
  windowCommits: z.number().int().positive().nullable().default(null),
  /** 除外適用後のコミット数 */
  commitCount: z.number().int().nonnegative(),
  shallow: z.boolean(),
  exclusions: z.object({
    merges: z.number().int().nonnegative(),
    bots: z.number().int().nonnegative(),
    formatOnly: z.number().int().nonnegative(),
    ignoreRevs: z.number().int().nonnegative(),
    largeChangesets: z.number().int().nonnegative(),
  }),
});

export const metaSchema = z.object({
  generatedAt: z.iso.datetime({ offset: true }),
  repoRoot: z.string(),
  toolVersion: z.string(),
  /** git 履歴が取得できなかった場合は null（churn/hotspot は縮退） */
  git: gitMetaSchema.nullable(),
});

export const fileChurnSchema = z.object({
  commits: z.number().int().nonnegative(),
  authors: z.number().int().nonnegative(),
  addedLines: z.number().int().nonnegative(),
  deletedLines: z.number().int().nonnegative(),
  firstSeen: z.string(),
  lastChanged: z.string(),
});

/**
 * Decomposed change-pattern metrics (docs/04-metrics.md §B-2). Deliberately
 * no combined score: each number is judged independently against
 * `changeContext` at the report root.
 */
export const fileChangePatternSchema = z.object({
  /**
   * Of the window's commit sequence split into changeContext.decileCount
   * equal-count slices, slices containing >=1 commit to this file.
   * Repository-intrinsic time: commits, not calendar units.
   */
  activeDeciles: z.number().int().nonnegative(),
  /** Change units since the file's last change (0 = in the newest commit) */
  recencyIndex: z.number().int().nonnegative(),
  /** Median other-files-per-commit; null when only large changesets touched it */
  coChangedFilesMedian: z.number().nullable(),
  /** Distinct other packages co-changed with (non-large commits) */
  partnerPackages: z.number().int().nonnegative(),
  /** Share of non-large commits that also touched another package */
  crossPackageShare: z.number().nullable(),
  /** Share of this file's commits that were large changesets */
  largeCommitShare: z.number(),
});

/**
 * File-level import graph entry — the structural blast radius
 * (docs/04-metrics.md §B-3, family 3). Static resolution; no type checker.
 */
export const fileGraphEntrySchema = z.object({
  /** Files importing this file directly — its immediate blast radius */
  dependents: z.number().int().nonnegative(),
  /** Of those, files whose every import of this file is type-only */
  typeOnlyDependents: z.number().int().nonnegative(),
  /** Files that can reach this file through imports — the ripple upper bound */
  transitiveDependents: z.number().int().nonnegative(),
  /** Resolved imports going out of this file */
  dependencies: z.number().int().nonnegative(),
});

/** Resolution diagnostics for the file graph — published, not guessed at */
export const fileGraphMetaSchema = z.object({
  files: z.number().int().nonnegative(),
  edges: z.number().int().nonnegative(),
  /** Imports of packages outside the workspace (expected, skipped) */
  externalImports: z.number().int().nonnegative(),
  /** Imports that should have resolved but did not (aliases, misses) */
  unresolvedImports: z.number().int().nonnegative(),
});

/** Repository context the per-file change patterns are judged against */
export const changeContextSchema = z.object({
  /** Slices in the intrinsic-time split: min(10, commits) */
  decileCount: z.number().int().nonnegative(),
  repoCoChangedFilesMedian: z.number(),
  commits: z.number().int().nonnegative(),
  largeChangesets: z.number().int().nonnegative(),
});

export const hotspotSchema = z.object({
  score: z.number(),
  components: z.object({
    changeFrequency: z.number(),
    complexity: z.number(),
    frequencyRank: z.number(),
    complexityRank: z.number(),
    frequencyMinmax: z.number(),
    complexityMinmax: z.number(),
  }),
});

/** AST 比較による churn 検証結果（--verify-churn 指定時のみ） */
export const churnVerificationSchema = z.object({
  rawCommits: z.number().int().nonnegative(),
  effectiveCommits: z.number().int().nonnegative(),
  effectiveRatio: z.number(),
  breakdown: z.object({
    changed: z.number().int().nonnegative(),
    "rename-only": z.number().int().nonnegative(),
    "format-only": z.number().int().nonnegative(),
    /** リテラル値だけの書き換え（バージョンバンプ・生成値ファイルの再生成） */
    "value-only": z.number().int().nonnegative(),
    /** 内容が完全に同一（ファイル移動・モード変更） */
    identical: z.number().int().nonnegative(),
    unknown: z.number().int().nonnegative(),
  }),
});

/** Code Health の完全な内訳（CodeScene のブラックボックスに対する透明版） */
export const smellSchema = z.object({
  kind: z.enum([
    "complex-method",
    "high-cognitive-complexity",
    "large-file",
    "many-arguments",
  ]),
  severity: z.number(),
  /** この smell が health から引いた点数 */
  penalty: z.number(),
  value: z.number(),
  threshold: z.number(),
  locations: z.array(z.string()),
  explanation: z.string(),
});

export const fileHealthSchema = z.object({
  score: z.number(),
  smells: z.array(smellSchema),
  /** LoC だけで決めた場合のスコア（正直さのためのベースライン） */
  locBaselineScore: z.number(),
  baselineDelta: z.number(),
});

export const fileOwnershipSchema = z.object({
  mainDeveloper: z.string().nullable(),
  mainDeveloperShare: z.number(),
  minorContributors: z.number().int().nonnegative(),
  contributors: z.number().int().nonnegative(),
});

export const busFactorSchema = z.object({
  busFactor: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  orphanedRatio: z.number(),
  keyDevelopers: z.array(
    z.object({
      email: z.string(),
      ownedFiles: z.number().int().nonnegative(),
    }),
  ),
});

export const fileEntrySchema = z.object({
  path: z.string(),
  package: z.string().nullable(),
  lines: z.number().int().nonnegative(),
  loc: z.number().int().nonnegative(),
  complexity: z.object({
    cyclomatic: z.number().int().nonnegative(),
    cyclomaticMax: z.number().int().nonnegative(),
    cognitive: z.number().int().nonnegative(),
    cognitiveMax: z.number().int().nonnegative(),
  }),
  churn: fileChurnSchema.nullable(),
  /** Decomposed change pattern; null without git history */
  changePattern: fileChangePatternSchema.nullable().default(null),
  /** File-level import graph — needs no git history */
  graph: fileGraphEntrySchema,
  hotspot: hotspotSchema,
  /** 偽 churn 検証（オプトイン）。未実行なら null */
  churnVerification: churnVerificationSchema.nullable().default(null),
  /** Code Health と smell の完全な内訳 */
  health: fileHealthSchema,
  /** 所有者情報。git 履歴がなければ null */
  ownership: fileOwnershipSchema.nullable().default(null),
});

export const packageMetricsSchema = z.object({
  package: z.string(),
  files: z.number().int().nonnegative(),
  loc: z.number().int().nonnegative(),
  churnCommits: z.number().int().nonnegative(),
  hotspotSum: z.number(),
  hotspotLocWeighted: z.number(),
  /** LoC 重み付き平均の health。git 履歴がなくても算出できる */
  health: z.number().nullable().default(null),
  /** 知識の集中度。git 履歴がなければ null */
  busFactor: busFactorSchema.nullable().default(null),
});

export const authorSchema = z.object({
  email: z.string(),
  name: z.string(),
  commits: z.number().int().nonnegative(),
  addedLines: z.number().int().nonnegative(),
  ownedFiles: z.number().int().nonnegative(),
});

export const packageEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
  declared: z.boolean(),
  imported: z.boolean(),
  importingFiles: z.number().int().nonnegative(),
  typeOnly: z.boolean(),
});

const couplingPairShape = {
  a: z.string(),
  b: z.string(),
  shared: z.number().int().nonnegative(),
  revisionsA: z.number().int().nonnegative(),
  revisionsB: z.number().int().nonnegative(),
  degree: z.number(),
  confidenceAtoB: z.number(),
  confidenceBtoA: z.number(),
};

export const fileCouplingSchema = z.object(couplingPairShape);

export const packageCouplingSchema = z.object({
  ...couplingPairShape,
  /** hidden = 依存グラフに辺なし（dowsing の差別化） */
  kind: z.enum(["hidden", "type-only", "declared-only", "obvious"]),
  dependencyDirection: z.enum(["a->b", "b->a", "both"]).nullable(),
});

export const couplingSchema = z.object({
  /** 適用したフィルタ（式の透明性） */
  filters: z.object({
    minRevisions: z.number(),
    minShared: z.number(),
    minDegree: z.number(),
    maxChangesetSize: z.number(),
    limit: z.number(),
  }),
  /** coupling 計算から除外した巨大 changeset 数 */
  excludedLargeChangesets: z.number().int().nonnegative(),
  files: z.array(fileCouplingSchema),
  packages: z.array(packageCouplingSchema),
});

export const findingSchema = z.object({
  kind: z.enum([
    "hotspot-file",
    "hidden-coupling",
    "hotspot-package",
    "unused-dependency",
    "bus-factor",
    "unhealthy-package",
  ]),
  target: z.string(),
  severity: z.number(),
  summary: z.string(),
  evidence: z.record(z.string(), z.union([z.string(), z.number()])),
});

export const dowsingReportSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  meta: metaSchema,
  workspace: workspaceSchema,
  /** hotspot score 降順 */
  files: z.array(fileEntrySchema),
  /** hotspotSum 降順 */
  packages: z.array(packageMetricsSchema),
  /** パッケージ依存グラフ（宣言 + 実 import） */
  packageGraph: z.object({
    nodes: z.array(z.string()),
    edges: z.array(packageEdgeSchema),
  }),
  /** change coupling。git 履歴がなければ null */
  coupling: couplingSchema.nullable(),
  /** Context for judging files[].changePattern; null without git history */
  changeContext: changeContextSchema.nullable().default(null),
  /** File-graph resolution diagnostics */
  fileGraph: fileGraphMetaSchema,
  /** 合成インサイト（severity 降順） */
  findings: z.array(findingSchema),
  /** 貢献者一覧（mailmap 正規化・bot 除外後）。git 履歴がなければ空 */
  authors: z.array(authorSchema).default([]),
  /** 使用した複雑度プロキシと health の設定（式の透明性のため出力に含める） */
  config: z.object({
    complexity: z.enum(["loc", "cyclomatic", "cognitive"]),
    healthThresholds: z
      .object({
        cyclomatic: z.number(),
        cognitive: z.number(),
        fileLoc: z.number(),
        arguments: z.number(),
      })
      .optional(),
    healthWeights: z.record(z.string(), z.number()).optional(),
  }),
  // Phase 4 以降: diagnoses / fixReports（docs/05-architecture.md 参照）
});

export type DowsingReport = z.infer<typeof dowsingReportSchema>;
export type DowsingWorkspace = z.infer<typeof workspaceSchema>;
export type DowsingFileEntry = z.infer<typeof fileEntrySchema>;
export type DowsingPackageCoupling = z.infer<typeof packageCouplingSchema>;
export type DowsingFinding = z.infer<typeof findingSchema>;
export type DowsingFileHealth = z.infer<typeof fileHealthSchema>;
export type DowsingSmell = z.infer<typeof smellSchema>;
export type DowsingAuthor = z.infer<typeof authorSchema>;
