/**
 * @yacs/agent — レイヤ2（LLM 診断）とレイヤ3（閉ループ）。Phase 4 で実装。
 *
 * 予定（docs/05-architecture.md）:
 * - diagnose(report, topN): hotspot 上位 N 件を Claude API + 構造化出力で診断
 * - fix(target): Claude Code / Agent SDK へ修正を委任し、tsc・テストで検証、
 *   health 差分を実測して fixReport を返す
 */
export const AGENT_LAYER_STATUS = "not-implemented (Phase 4)" as const;
