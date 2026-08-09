import { describe, expect, it } from "vite-plus/test";
import { runBacktest } from "../src/core/ci/backtest.js";
import type { GitCommit } from "../src/core/git/types.js";

/**
 * 手計算期待値つきの合成履歴(golden fixture の規律)。
 *
 * index: files        状況
 * 0-10 : [c] ×11      ウォームアップ(replayStart=11 に固定するための詰め物)
 * 11   : [a]          ペア未成立 → 発火なし、a の cold touch
 * 12   : [a]          同上
 * 13-20: [a,b] ×8     共変更 8 回(両側変更なので発火対象外)
 * 21   : [a]          窓内 revA=10, revB=8, shared=8, conf(a→b)=0.8 → 発火
 * 22   : [b]          conf(b→a)=8/8=1.0 → 発火(追補は来ない)
 *
 * 発火 2 件。fire@21 は 22 で同一作者が b を編集 → hit。fire@22 は miss。
 * 対照: fire@21 の cold touch は 11,12(13-20 は相手 b も触るので不適格)、
 * 最近傍 12 → その後 13 で b が編集される → control hit。
 * fire@22 の b の cold touch は全て a も触るので対照なし。
 * → precision 0.5, control 1.0, ratio 0.5, replayed 12。
 */

let seq = 0;
function commit(files: string[]): GitCommit {
  seq += 1;
  return {
    hash: `c${String(seq).padStart(4, "0")}`,
    date: "2026-01-01T00:00:00+09:00",
    authorName: "X",
    authorEmail: "x@example.com",
    subject: `commit ${String(seq)}`,
    files: files.map((path) => ({ path, added: 1, deleted: 0 })),
    isBot: false,
    isFormatOnly: false,
    isIgnored: false,
    isLarge: false,
  };
}

function history(): GitCommit[] {
  seq = 0;
  const commits: GitCommit[] = [];
  for (let i = 0; i < 11; i += 1) commits.push(commit(["c.ts"]));
  commits.push(commit(["a.ts"]));
  commits.push(commit(["a.ts"]));
  for (let i = 0; i < 8; i += 1) commits.push(commit(["a.ts", "b.ts"]));
  commits.push(commit(["a.ts"]));
  commits.push(commit(["b.ts"]));
  return commits;
}

const OPTS = { windowCommits: 100, followUp: 5, refreshEvery: 1 };

describe("runBacktest", () => {
  it("発火・追補・対照を手計算どおりに数える", () => {
    const result = runBacktest(history(), OPTS);
    expect(result.replayed).toBe(12);
    expect(result.firePoints).toBe(2);
    expect(result.hits).toBe(1);
    expect(result.precision).toBeCloseTo(0.5);
    expect(result.controlPoints).toBe(1);
    expect(result.controlHits).toBe(1);
    expect(result.controlPrecision).toBeCloseTo(1.0);
    expect(result.ratio).toBeCloseTo(0.5);
    expect(result.warningsPerCU).toBeCloseTo(2 / 12);
    // 発火 20 件未満は判定しない
    expect(result.verdict).toBe("insufficient");
  });

  it("ignorePairs に載せたペアは発火しない", () => {
    const result = runBacktest(history(), {
      ...OPTS,
      ignorePairs: [["b.ts", "a.ts"]],
    });
    expect(result.firePoints).toBe(0);
    expect(result.precision).toBeNull();
  });

  it("閾値を上げると発火が消える(shared 9 > 実際の 8)", () => {
    const result = runBacktest(history(), {
      ...OPTS,
      coChange: { minShared: 9 },
    });
    expect(result.firePoints).toBe(0);
  });

  it("replayCommits は履歴の末尾だけを再生する", () => {
    const result = runBacktest(history(), { ...OPTS, replayCommits: 6 });
    expect(result.replayed).toBe(6);
  });
});
