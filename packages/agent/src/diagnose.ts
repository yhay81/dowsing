import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { YacsReport } from "@yacs/core";
import { extractJson, runClaudeCli, type RunResult } from "./executor.js";

/**
 * レイヤ2: LLM 診断（docs/05-architecture.md）。
 *
 * 決定的メトリクス（レイヤ1）が「どこが危険か」を安く・全ファイルに対して出すのに対し、
 * ここでは**上位 N 件だけ**に絞って「なぜ危険か・どう直すか・どれくらいかかるか」を得る。
 * コストが件数に比例するため、対象は必ず絞る。
 *
 * 出力は決定的メトリクスと**明確に分離**して扱う（透明性原則）。
 * これは計測値ではなく所見であり、モデルと生成時刻を必ず添える。
 */

export const refactorStepSchema = z.object({
  order: z.number().int().min(1),
  action: z.string(),
  rationale: z.string(),
});

export const diagnosisSchema = z.object({
  path: z.string(),
  /** なぜこのファイルが危険か（メトリクスの数値ではなく中身の説明） */
  whyRisky: z.string(),
  /** 具体的なリファクタ手順 */
  refactorPlan: z.array(refactorStepSchema),
  /** 見積もり: small (1h以内) / medium (半日) / large (数日) */
  estimatedEffort: z.enum(["small", "medium", "large"]),
  /** 変更に伴うリスク */
  risks: z.array(z.string()),
  /** 触ってはいけない/慎重に扱う箇所 */
  cautions: z.array(z.string()).default([]),
});

export type Diagnosis = z.infer<typeof diagnosisSchema>;

export interface DiagnosisRecord extends Diagnosis {
  model: string;
  generatedAt: string;
  costUsd: number | null;
}

export interface DiagnoseOptions {
  rootDir: string;
  report: YacsReport;
  /** 診断する hotspot 上位件数（既定 3。コストが比例するので小さく） */
  top?: number;
  model?: string;
  /** ファイル本文を渡す上限行数（既定 400） */
  maxLines?: number;
  log?: (line: string) => void;
}

const OUTPUT_CONTRACT = `
必ず以下の形式の JSON **のみ** を出力してください（前後に説明文を書かないこと）:
{
  "whyRisky": "なぜこのファイルが変更しづらい/壊れやすいのか。メトリクスの数値の言い換えではなく、コードの中身に基づいて",
  "refactorPlan": [{"order": 1, "action": "具体的な操作", "rationale": "なぜそれが効くか"}],
  "estimatedEffort": "small" | "medium" | "large",
  "risks": ["変更によって壊れうるもの"],
  "cautions": ["慎重に扱うべき箇所"]
}`.trim();

function buildPrompt(
  file: YacsReport["files"][number],
  source: string,
  truncated: boolean,
): string {
  const churn = file.churn;
  const verification = file.churnVerification;
  const metricLines = [
    `- 変更頻度: ${file.hotspot.components.changeFrequency} コミット` +
      (verification !== null
        ? `（AST 比較で実質的な変更は ${verification.effectiveCommits} 回。残りはリネーム・整形）`
        : ""),
    `- 実効 LoC: ${file.loc}`,
    `- Cyclomatic: 合計 ${file.complexity.cyclomatic} / 最大 ${file.complexity.cyclomaticMax}`,
    `- Cognitive: 合計 ${file.complexity.cognitive} / 最大 ${file.complexity.cognitiveMax}`,
    churn !== null ? `- 関与した開発者: ${churn.authors} 人` : null,
    `- hotspot スコア: ${file.hotspot.score.toFixed(3)}（変更頻度ランク × 複雑度ランク）`,
  ].filter((l): l is string => l !== null);

  return `あなたは TypeScript モノレポのリファクタリング候補を評価しています。

対象ファイル: ${file.path}
所属パッケージ: ${file.package ?? "(なし)"}

このファイルは「頻繁に変更される × 複雑」という理由で hotspot 上位に挙がりました:
${metricLines.join("\n")}

以下がファイルの内容です${truncated ? "（長いため冒頭のみ）" : ""}:
\`\`\`typescript
${source}
\`\`\`

このファイルを実際に読んで、リファクタリングの価値と方法を評価してください。
メトリクスの数値をそのまま言い換えるのではなく、**コードの中身**に基づいて判断すること。
リファクタリングする価値が低いと判断したなら、その旨を whyRisky に正直に書いてください。

${OUTPUT_CONTRACT}`;
}

/** hotspot 上位 N 件を診断する */
export async function diagnoseHotspots(
  options: DiagnoseOptions,
): Promise<{ diagnoses: DiagnosisRecord[]; totalCostUsd: number }> {
  const log = options.log ?? ((): void => {});
  const top = options.top ?? 3;
  const maxLines = options.maxLines ?? 400;
  const model = options.model ?? "claude-opus-5";

  const targets = options.report.files
    .filter((f) => f.hotspot.score > 0)
    .slice(0, top);

  const diagnoses: DiagnosisRecord[] = [];
  let totalCost = 0;

  for (const [index, file] of targets.entries()) {
    log(`診断中 (${index + 1}/${targets.length}): ${file.path}`);
    let source: string;
    try {
      source = await readFile(join(options.rootDir, file.path), "utf8");
    } catch {
      log(`  ⚠ 読み込めませんでした: ${file.path}`);
      continue;
    }
    const lines = source.split("\n");
    const truncated = lines.length > maxLines;
    const body = truncated ? lines.slice(0, maxLines).join("\n") : source;

    let run: RunResult;
    try {
      run = await runClaudeCli({
        cwd: options.rootDir,
        prompt: buildPrompt(file, body, truncated),
        allowEdits: false,
        model,
        maxTurns: 3,
      });
    } catch (error) {
      log(`  ⚠ 診断に失敗: ${error instanceof Error ? error.message : "unknown"}`);
      continue;
    }
    totalCost += run.costUsd ?? 0;
    if (run.isError) {
      log("  ⚠ エージェントがエラーを返しました");
      continue;
    }

    const parsed = diagnosisSchema
      .omit({ path: true })
      .safeParse(extractJson(run.text));
    if (!parsed.success) {
      log(`  ⚠ 診断結果を解析できませんでした: ${file.path}`);
      continue;
    }
    diagnoses.push({
      path: file.path,
      ...parsed.data,
      model,
      generatedAt: new Date().toISOString(),
      costUsd: run.costUsd,
    });
  }

  return { diagnoses, totalCostUsd: totalCost };
}
