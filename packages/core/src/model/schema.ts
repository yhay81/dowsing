import { z } from "zod";

/**
 * yacs.json の正規スキーマ。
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
  manager: z.enum(["pnpm", "npm-or-yarn", "single-package"]),
  tools: z.object({
    turborepo: z.boolean(),
    nx: z.boolean(),
  }),
  packages: z.array(workspacePackageSchema),
});

/** 透明性原則: 除外・補正の件数をすべて出力に含める（docs/09-pitfalls.md） */
export const gitMetaSchema = z.object({
  since: z.string(),
  until: z.string().nullable(),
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
  hotspot: hotspotSchema,
});

export const packageMetricsSchema = z.object({
  package: z.string(),
  files: z.number().int().nonnegative(),
  loc: z.number().int().nonnegative(),
  churnCommits: z.number().int().nonnegative(),
  hotspotSum: z.number(),
  hotspotLocWeighted: z.number(),
});

export const yacsReportSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  meta: metaSchema,
  workspace: workspaceSchema,
  /** hotspot score 降順 */
  files: z.array(fileEntrySchema),
  /** hotspotSum 降順 */
  packages: z.array(packageMetricsSchema),
  /** 使用した複雑度プロキシ（式の透明性のため出力に含める） */
  config: z.object({
    complexity: z.enum(["loc", "cyclomatic", "cognitive"]),
  }),
  // Phase 2 以降: coupling / findings
  // Phase 4 以降: diagnoses / fixReports（docs/05-architecture.md 参照）
});

export type YacsReport = z.infer<typeof yacsReportSchema>;
export type YacsWorkspace = z.infer<typeof workspaceSchema>;
export type YacsFileEntry = z.infer<typeof fileEntrySchema>;
