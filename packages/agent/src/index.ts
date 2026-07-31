/**
 * @dowse/agent — レイヤ2（LLM 診断）とレイヤ3（閉ループ）。
 *
 * レイヤ1（決定的メトリクス）が「どこが危険か」を安く全ファイルに対して出し、
 * ここでは対象を絞って「なぜ危険か・どう直すか」を得て、実際に直させ、
 * **効果を実測して返す**（docs/00-vision.md 賭け 6）。
 *
 * 実行基盤は Claude Code CLI への委任を第一候補にする（docs/06-stack.md）。
 * ユーザーの既存の認証・権限設定に乗れるため、API キーの追加設定が要らない。
 */

export {
  detectExecutor,
  runClaudeCli,
  describeAgentError,
  extractJson,
  type ExecutorKind,
  type ExecutorAvailability,
  type RunOptions,
  type RunResult,
} from "./executor.js";

export {
  diagnoseHotspots,
  diagnosisSchema,
  refactorStepSchema,
  type Diagnosis,
  type DiagnosisRecord,
  type DiagnoseOptions,
} from "./diagnose.js";

export {
  verifyWorkspace,
  inferVerificationCommands,
  type VerifyOptions,
  type VerificationResult,
  type CommandResult,
} from "./verify.js";

export {
  inspectWorkingTree,
  createWorkBranch,
  currentHead,
  diffStat,
  revertAll,
  abandonBranch,
  type WorkingTreeState,
  type DiffStat,
} from "./git-guard.js";

export {
  fixTarget,
  fixTargets,
  type FixOptions,
  type FixReport,
  type FixOutcome,
  type ComplexityDelta,
  type ComplexitySnapshot,
} from "./fix.js";
