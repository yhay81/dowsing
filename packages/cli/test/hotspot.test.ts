import { describe, expect, it } from "vite-plus/test";
import {
  computeHotspots,
  aggregateHotspotsByPackage,
} from "../src/core/metrics/hotspot.js";
import type { ScannedFile } from "../src/core/ast/scan.js";
import type { FileChurn } from "../src/core/metrics/churn.js";

function file(path: string, pkg: string | null, loc: number): ScannedFile {
  return {
    path,
    package: pkg,
    lines: loc,
    loc,
    commentLines: 0,
    blankLines: 0,
    cyclomatic: { total: 1, max: 1 },
    cognitive: { total: 0, max: 0 },
    functions: [],
    imports: [],
    importBindings: [],
    exports: [],
    exportStars: [],
    parseErrors: 0,
  };
}

function churnOf(commits: number): FileChurn {
  return {
    path: "",
    commits,
    authors: 1,
    addedLines: commits * 10,
    deletedLines: 0,
    firstSeen: "2026-01-01T00:00:00+09:00",
    lastChanged: "2026-06-01T00:00:00+09:00",
  };
}

describe("computeHotspots", () => {
  // 固定入力 → 既知の出力（ゴールデン。docs/04-metrics.md §B の式）
  const files = [
    file("big-hot.ts", "@x/a", 300), // 高頻度 × 高複雑度 → 1位
    file("big-cold.ts", "@x/a", 400), // 変更なし → score 0
    file("small-hot.ts", "@x/b", 50), // 高頻度 × 低複雑度
    file("small-cold.ts", "@x/b", 10),
  ];
  const churn = new Map<string, FileChurn>([
    ["big-hot.ts", churnOf(9)],
    ["small-hot.ts", churnOf(10)],
    ["small-cold.ts", churnOf(1)],
  ]);

  it("hotspot_score = rank(freq) × rank(complexity)", () => {
    const hotspots = computeHotspots(files, churn, "loc");
    expect(hotspots.map((h) => h.path)).toEqual([
      "big-hot.ts",
      "small-hot.ts",
      "small-cold.ts",
      "big-cold.ts",
    ]);

    const top = hotspots[0];
    // freq: [9,0,10,1] → rank(9) = 3/4。loc: [300,400,50,10] → rank(300) = 3/4
    expect(top?.components.frequencyRank).toBeCloseTo(3 / 4);
    expect(top?.components.complexityRank).toBeCloseTo(3 / 4);
    expect(top?.score).toBeCloseTo(9 / 16);

    // 変更ゼロのファイルは score 0（複雑でも触らなければ ROI なし）
    const cold = hotspots.find((h) => h.path === "big-cold.ts");
    expect(cold?.score).toBe(0);
    expect(cold?.components.complexityRank).toBeCloseTo(1); // 複雑度自体は最大
  });

  it("内訳に min-max 正規化も保持する", () => {
    const hotspots = computeHotspots(files, churn, "loc");
    const top = hotspots.find((h) => h.path === "big-hot.ts");
    expect(top?.components.frequencyMinmax).toBeCloseTo(0.9);
    expect(top?.components.complexityMinmax).toBeCloseTo((300 - 10) / 390);
  });

  it("package 集約は Σ と LoC 重み平均の両方を出す", () => {
    const hotspots = computeHotspots(files, churn, "loc");
    const packages = aggregateHotspotsByPackage(files, hotspots, churn);
    const a = packages.find((p) => p.package === "@x/a");
    const bigHotScore =
      hotspots.find((h) => h.path === "big-hot.ts")?.score ?? 0;
    expect(a?.files).toBe(2);
    expect(a?.loc).toBe(700);
    expect(a?.churnCommits).toBe(9);
    expect(a?.hotspotSum).toBeCloseTo(bigHotScore);
    expect(a?.hotspotLocWeighted).toBeCloseTo((bigHotScore * 300) / 700);
  });
});
