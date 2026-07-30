import { z } from "zod";

/**
 * yacs.json の正規スキーマ。
 * docs/05-architecture.md のデータモデルを段階的に実装する。
 * Phase 0 時点では meta + workspace のみ。後方互換のため schemaVersion を持つ。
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

export const metaSchema = z.object({
  generatedAt: z.iso.datetime(),
  repoRoot: z.string(),
  toolVersion: z.string(),
});

export const yacsReportSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  meta: metaSchema,
  workspace: workspaceSchema,
  // Phase 1 以降: files / packages(metrics) / authors / findings
  // Phase 4 以降: diagnoses / fixReports（docs/05-architecture.md 参照）
});

export type YacsReport = z.infer<typeof yacsReportSchema>;
export type YacsWorkspace = z.infer<typeof workspaceSchema>;
