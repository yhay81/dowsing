import { describe, expect, it } from "vite-plus/test";
import { describeAgentError } from "../src/executor.js";
import type { RunResult } from "../src/executor.js";

function run(overrides: Partial<RunResult> = {}): RunResult {
  return {
    text: "",
    isError: true,
    turns: 1,
    costUsd: 0,
    durationMs: 0,
    permissionDenials: 0,
    stopReason: null,
    ...overrides,
  };
}

describe("describeAgentError", () => {
  it("実際の理由を本文から拾う", () => {
    // Claude Code は失敗時も subtype: "success" を返すことがあり、
    // 理由は result テキストにしか入らない。実測で利用上限に達したとき
    // 「エージェントがエラーを返しました (success)」としか出ず原因が追えなかった
    const message = describeAgentError(
      run({
        stopReason: "success",
        text: "You've hit your weekly limit · resets Aug 2 at 4pm (Asia/Tokyo)",
      }),
    );
    expect(message).toContain("weekly limit");
    expect(message).not.toContain("(success)");
  });

  it("意味のある stopReason は残す", () => {
    const message = describeAgentError(
      run({ stopReason: "error_max_turns", text: "" }),
    );
    expect(message).toContain("error_max_turns");
  });

  it("本文が無くても 1 行になる", () => {
    expect(describeAgentError(run())).toBe("エージェントがエラーを返しました");
  });

  it("長い本文は切り詰めて 1 行に潰す", () => {
    const message = describeAgentError(
      run({ text: `${"あ".repeat(500)}\n\n改行も潰す` }),
    );
    expect(message).not.toContain("\n");
    expect(message.length).toBeLessThan(360);
  });
});
