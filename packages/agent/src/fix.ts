import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { analyzeSource, type FileAstMetrics } from "@dowse/core";
import type { Diagnosis } from "./diagnose.js";
import { describeAgentError, runClaudeCli } from "./executor.js";
import {
  abandonBranch,
  createWorkBranch,
  currentHead,
  diffStat,
  inspectWorkingTree,
  revertAll,
  type DiffStat,
} from "./git-guard.js";
import { verifyWorkspace, type VerificationResult } from "./verify.js";

/**
 * レイヤ3: 閉ループ（docs/00-vision.md 賭け 6）。
 *
 *   計測 → 診断 → 修正 → 検証 → **効果の実測**
 *
 * 「ROI が最大」という主張を予測（ランキング）で終わらせず、
 * 修正前後の複雑度を実測して差分で示す。
 * 改善しなかった場合も、そのまま正直に報告する。
 */

export interface ComplexitySnapshot {
  loc: number;
  cyclomatic: number;
  cyclomaticMax: number;
  cognitive: number;
  cognitiveMax: number;
  functions: number;
}

export interface ComplexityDelta {
  before: ComplexitySnapshot;
  after: ComplexitySnapshot;
  /** after - before（負の値 = 改善） */
  diff: ComplexitySnapshot;
  /** 主要指標（cognitive 合計）が改善したか */
  improved: boolean;
}

export type FixOutcome =
  | "applied"
  | "reverted-verification-failed"
  | "reverted-too-large"
  | "no-change"
  | "aborted-dirty-tree"
  | "agent-error";

export interface FixReport {
  target: string;
  outcome: FixOutcome;
  /** 作業ブランチ名（作成された場合） */
  branch: string | null;
  baseCommit: string | null;
  diff: DiffStat | null;
  verification: VerificationResult | null;
  complexity: ComplexityDelta | null;
  costUsd: number | null;
  turns: number;
  durationMs: number;
  /** 人間向けの結論 */
  summary: string;
  agentText: string;
}

export interface FixOptions {
  rootDir: string;
  /** 対象ファイル（リポジトリルート相対） */
  target: string;
  diagnosis?: Diagnosis;
  /** 既定 true。true なら変更を検証したうえで必ず巻き戻す */
  dryRun?: boolean;
  /** 変更行数の上限。超えたら巻き戻す（既定 400） */
  maxDiffLines?: number;
  model?: string;
  maxTurns?: number;
  /** 検証コマンドの明示指定 */
  typecheckCommand?: string;
  testCommand?: string;
  /** 検証をスキップ（非推奨。テスト・CI 用） */
  skipVerification?: boolean;
  branchPrefix?: string;
  log?: (line: string) => void;
}

function snapshot(metrics: FileAstMetrics): ComplexitySnapshot {
  return {
    loc: metrics.loc,
    cyclomatic: metrics.cyclomatic.total,
    cyclomaticMax: metrics.cyclomatic.max,
    cognitive: metrics.cognitive.total,
    cognitiveMax: metrics.cognitive.max,
    functions: metrics.functions.length,
  };
}

async function measure(
  rootDir: string,
  target: string,
): Promise<ComplexitySnapshot | null> {
  try {
    const source = await readFile(join(rootDir, target), "utf8");
    return snapshot(analyzeSource(target, source));
  } catch {
    return null;
  }
}

function buildFixPrompt(target: string, diagnosis?: Diagnosis): string {
  const plan =
    diagnosis === undefined
      ? ""
      : `
事前の診断では次のように評価されています:

なぜ危険か: ${diagnosis.whyRisky}

推奨手順:
${diagnosis.refactorPlan
  .map((s) => `${String(s.order)}. ${s.action} — ${s.rationale}`)
  .join("\n")}

想定リスク:
${diagnosis.risks.map((r) => `- ${r}`).join("\n")}
${
  diagnosis.cautions.length > 0
    ? `\n慎重に扱うべき箇所:\n${diagnosis.cautions.map((c) => `- ${c}`).join("\n")}`
    : ""
}
`;

  return `${target} をリファクタリングしてください。このファイルは「頻繁に変更される × 複雑」という理由で技術的負債の優先対象に挙がっています。
${plan}
制約:
- **振る舞いを一切変えないこと**。純粋なリファクタリングであり、機能追加・バグ修正・仕様変更はしない。
- 既存のテストが通ることを最優先にする。テストの期待値を変更して通すのは禁止。
- 変更は ${target} とその抽出先に限定する。無関係なファイルは触らない。
- 公開 API（export されているシンボル）のシグネチャは変えない。呼び出し側を壊さないこと。
- 周辺コードのスタイル・命名・コメントの粒度に合わせる。
- 型エラーが出ないことを確認する。

目的は「読みやすさ」と「変更しやすさ」の改善です。複雑な関数の分割、深いネストの解消、
重複の除去などが有効です。意味のある改善ができないと判断したら、無理に変更せず
その理由を述べて終了してください。

作業が終わったら、何をどう変えたかを簡潔に説明してください。`;
}

/**
 * 1 ファイルに対して閉ループを実行する。
 * dry-run（既定）では検証と計測まで行い、必ず変更を巻き戻す。
 */
export async function fixTarget(options: FixOptions): Promise<FixReport> {
  const log = options.log ?? ((): void => {});
  const dryRun = options.dryRun ?? true;
  const maxDiffLines = options.maxDiffLines ?? 400;
  const started = Date.now();

  const empty: Omit<FixReport, "outcome" | "summary"> = {
    target: options.target,
    branch: null,
    baseCommit: null,
    diff: null,
    verification: null,
    complexity: null,
    costUsd: null,
    turns: 0,
    durationMs: 0,
    agentText: "",
  };

  // 安全弁 1: 未コミットの変更がある状態では実行しない
  const tree = await inspectWorkingTree(options.rootDir);
  if (!tree.clean) {
    return {
      ...empty,
      outcome: "aborted-dirty-tree",
      durationMs: Date.now() - started,
      summary: `未コミットの変更が ${tree.dirtyFiles.length} 件あります。コミットまたは stash してから実行してください。`,
    };
  }

  const before = await measure(options.rootDir, options.target);
  const baseCommit = await currentHead(options.rootDir);

  // 安全弁 2: 作業を専用ブランチへ隔離する
  const branch = `${options.branchPrefix ?? "dowse/fix"}-${options.target
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)}-${baseCommit.slice(0, 7)}`;
  await createWorkBranch(options.rootDir, branch);
  log(`作業ブランチを作成: ${branch}`);

  const finish = async (
    outcome: FixOutcome,
    summary: string,
    extra: Partial<FixReport>,
  ): Promise<FixReport> => {
    // dry-run または失敗時はブランチごと破棄して元の状態へ戻す
    const keep = outcome === "applied" && !dryRun;
    if (!keep) {
      await abandonBranch(options.rootDir, tree.currentBranch, branch);
      log(`変更を破棄し ${tree.currentBranch} に戻しました`);
    }
    return {
      ...empty,
      branch: keep ? branch : null,
      baseCommit,
      outcome,
      summary,
      durationMs: Date.now() - started,
      ...extra,
    };
  };

  log(`エージェントに修正を委任: ${options.target}`);
  let run;
  try {
    run = await runClaudeCli({
      cwd: options.rootDir,
      prompt: buildFixPrompt(options.target, options.diagnosis),
      allowEdits: true,
      ...(options.model !== undefined ? { model: options.model } : {}),
      maxTurns: options.maxTurns ?? 30,
    });
  } catch (error) {
    return finish(
      "agent-error",
      `エージェントの実行に失敗しました: ${error instanceof Error ? error.message : "unknown"}`,
      {},
    );
  }

  if (run.isError) {
    // 理由は run.text にしか入らない（Claude Code は失敗時も
    // subtype: "success" を返すことがある）。握り潰すと原因が追えない
    return finish("agent-error", describeAgentError(run), {
      agentText: run.text,
      costUsd: run.costUsd,
      turns: run.turns,
    });
  }

  const diff = await diffStat(options.rootDir);
  const base = {
    agentText: run.text,
    costUsd: run.costUsd,
    turns: run.turns,
    diff,
  };

  if (diff.filesChanged === 0) {
    return finish(
      "no-change",
      "エージェントは変更を加えませんでした（改善の余地がないと判断した可能性があります）",
      base,
    );
  }

  // 安全弁 3: 変更が大きすぎる場合は破棄する
  const changedLines = diff.insertions + diff.deletions;
  if (changedLines > maxDiffLines) {
    return finish(
      "reverted-too-large",
      `変更が大きすぎます（${changedLines} 行 > 上限 ${maxDiffLines}）。安全のため破棄しました。--max-diff-lines で調整できます。`,
      base,
    );
  }

  // 安全弁 4: 型チェックとテストを dowse 側で実行して検証する
  let verification: VerificationResult | null = null;
  if (options.skipVerification !== true) {
    verification = await verifyWorkspace({
      rootDir: options.rootDir,
      ...(options.typecheckCommand !== undefined
        ? { typecheckCommand: options.typecheckCommand }
        : {}),
      ...(options.testCommand !== undefined
        ? { testCommand: options.testCommand }
        : {}),
      log,
    });
    if (!verification.passed) {
      const failed = [
        verification.typecheck?.ok === false ? "型チェック" : null,
        verification.tests?.ok === false ? "テスト" : null,
      ].filter((f): f is string => f !== null);
      return finish(
        "reverted-verification-failed",
        failed.length > 0
          ? `${failed.join(" と ")}が失敗したため変更を破棄しました`
          : "検証を実行できなかったため変更を破棄しました",
        { ...base, verification },
      );
    }
  }

  // 効果の実測
  const after = await measure(options.rootDir, options.target);
  let complexity: ComplexityDelta | null = null;
  if (before !== null && after !== null) {
    complexity = {
      before,
      after,
      diff: {
        loc: after.loc - before.loc,
        cyclomatic: after.cyclomatic - before.cyclomatic,
        cyclomaticMax: after.cyclomaticMax - before.cyclomaticMax,
        cognitive: after.cognitive - before.cognitive,
        cognitiveMax: after.cognitiveMax - before.cognitiveMax,
        functions: after.functions - before.functions,
      },
      improved: after.cognitive < before.cognitive,
    };
  }

  const delta = complexity?.diff;
  const effect =
    delta === undefined
      ? "複雑度を計測できませんでした"
      : `cognitive ${delta.cognitive >= 0 ? "+" : ""}${delta.cognitive}` +
        ` / cyclomatic ${delta.cyclomatic >= 0 ? "+" : ""}${delta.cyclomatic}` +
        ` / LoC ${delta.loc >= 0 ? "+" : ""}${delta.loc}`;

  return finish(
    "applied",
    dryRun
      ? `検証を通過しました（dry-run のため変更は破棄済み）。効果: ${effect}`
      : `変更を ${branch} に適用しました。効果: ${effect}`,
    { ...base, verification, complexity },
  );
}

/** 複数ファイルに順次適用する */
export async function fixTargets(
  options: Omit<FixOptions, "target"> & { targets: string[] },
): Promise<FixReport[]> {
  const reports: FixReport[] = [];
  for (const target of options.targets) {
    reports.push(await fixTarget({ ...options, target }));
  }
  return reports;
}

export { revertAll };
