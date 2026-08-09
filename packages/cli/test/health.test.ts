import { describe, expect, it } from "vite-plus/test";
import {
  calibrateThresholds,
  computeFileHealth,
  aggregateHealthByPackage,
  DEFAULT_THRESHOLDS,
  DEFAULT_WEIGHTS,
} from "../src/core/metrics/health.js";
import type { ScannedFile } from "../src/core/ast/scan.js";
import type { FunctionMetric } from "../src/core/ast/metrics.js";

function fn(
  name: string,
  overrides: Partial<FunctionMetric> = {},
): FunctionMetric {
  return {
    name,
    startLine: 1,
    endLine: 10,
    params: 1,
    cyclomatic: 1,
    cognitive: 0,
    ...overrides,
  };
}

function file(path: string, overrides: Partial<ScannedFile> = {}): ScannedFile {
  return {
    path,
    package: "@x/a",
    lines: 100,
    loc: 100,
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
    ...overrides,
  };
}

describe("computeFileHealth", () => {
  it("smell がなければ満点", () => {
    const health = computeFileHealth(file("clean.ts"));
    expect(health.score).toBe(10);
    expect(health.smells).toEqual([]);
  });

  it("penalty は weight × severity で、内訳が完全に追える", () => {
    // cognitive 閾値 15 の 2 倍超過 → severity = (45-15)/30 = 1.0（飽和）
    const health = computeFileHealth(
      file("complex.ts", {
        functions: [fn("big", { cognitive: 45, cyclomatic: 1 })],
      }),
    );
    const smell = health.smells.find(
      (s) => s.kind === "high-cognitive-complexity",
    );
    expect(smell).toBeDefined();
    expect(smell?.severity).toBeCloseTo(1);
    expect(smell?.penalty).toBeCloseTo(
      DEFAULT_WEIGHTS["high-cognitive-complexity"],
    );
    expect(smell?.threshold).toBe(DEFAULT_THRESHOLDS.cognitive);
    expect(smell?.value).toBe(45);
    // スコアは 10 − penalty の合計に一致する（再現可能）
    const totalPenalty = health.smells.reduce((sum, s) => sum + s.penalty, 0);
    expect(health.score).toBeCloseTo(10 - totalPenalty);
    // どの関数が原因か特定できる
    expect(smell?.locations[0]).toContain("big");
  });

  it("閾値ちょうどでは smell にならない", () => {
    const health = computeFileHealth(
      file("edge.ts", {
        functions: [
          fn("f", {
            cyclomatic: DEFAULT_THRESHOLDS.cyclomatic,
            cognitive: DEFAULT_THRESHOLDS.cognitive,
          }),
        ],
        loc: DEFAULT_THRESHOLDS.fileLoc,
      }),
    );
    expect(health.smells).toEqual([]);
    expect(health.score).toBe(10);
  });

  it("すべての smell が飽和しても既定の重みでは 2.0 が下限", () => {
    const health = computeFileHealth(
      file("terrible.ts", {
        loc: 5000,
        functions: [
          fn("monster", { cyclomatic: 200, cognitive: 300, params: 20 }),
        ],
      }),
    );
    expect(health.smells).toHaveLength(4);
    // 既定の重みの合計は 8.0 なので、最悪でも 10 − 8 = 2.0。
    // smell を追加すれば下限は下がる（漸増する設計）。
    const totalWeight = Object.values(DEFAULT_WEIGHTS).reduce(
      (sum, w) => sum + w,
      0,
    );
    expect(totalWeight).toBeCloseTo(8);
    expect(health.score).toBeCloseTo(10 - totalWeight);
  });

  it("penalty が 9 を超えてもスコアは 1.0 でクランプされる", () => {
    const health = computeFileHealth(
      file("terrible.ts", {
        loc: 5000,
        functions: [fn("monster", { cognitive: 300 })],
      }),
      { weights: { "high-cognitive-complexity": 20 } },
    );
    expect(health.score).toBe(1);
  });

  it("LoC ベースラインとの差分を出す（health が LoC の言い換えでないことの検証）", () => {
    // LoC は小さいが認知的複雑度が高いファイル
    const health = computeFileHealth(
      file("dense.ts", {
        loc: 50,
        functions: [fn("tricky", { cognitive: 40 })],
      }),
    );
    expect(health.locBaselineScore).toBe(10); // LoC だけ見れば健全
    expect(health.score).toBeLessThan(10); // 実際は問題あり
    expect(health.baselineDelta).toBeLessThan(0);
  });

  it("閾値と重みを上書きできる", () => {
    const strict = computeFileHealth(
      file("f.ts", { functions: [fn("f", { cognitive: 10 })] }),
      {
        thresholds: { cognitive: 5 },
        weights: { "high-cognitive-complexity": 10 },
      },
    );
    expect(strict.score).toBeLessThan(10);
    const smell = strict.smells[0];
    expect(smell?.threshold).toBe(5);
  });

  it("penalty 降順で並ぶ（何が最も効いているか一目で分かる）", () => {
    const health = computeFileHealth(
      file("mixed.ts", {
        loc: 900,
        functions: [fn("f", { cyclomatic: 30, cognitive: 50, params: 8 })],
      }),
    );
    const penalties = health.smells.map((s) => s.penalty);
    expect([...penalties].sort((a, b) => b - a)).toEqual(penalties);
  });
});

describe("aggregateHealthByPackage", () => {
  it("LoC 重み付き平均で集約する", () => {
    const files = [
      file("big.ts", { loc: 900, functions: [fn("f", { cognitive: 60 })] }),
      file("small.ts", { loc: 100 }),
    ];
    const healths = new Map(files.map((f) => [f.path, computeFileHealth(f)]));
    const [pkg] = aggregateHealthByPackage(files, healths);
    expect(pkg).toBeDefined();
    if (pkg === undefined) return;

    const bigScore = healths.get("big.ts")?.score ?? 0;
    const smallScore = healths.get("small.ts")?.score ?? 0;
    // 大きいファイルの寄与が重い
    expect(pkg.score).toBeCloseTo((bigScore * 900 + smallScore * 100) / 1000);
    expect(pkg.files).toBe(2);
    expect(pkg.worstFiles[0]?.path).toBe("big.ts");
    expect(pkg.smellCounts["large-file"]).toBe(1);
  });

  it("health が低い順に並ぶ", () => {
    const files = [
      file("a.ts", { package: "@x/good", loc: 50 }),
      file("b.ts", {
        package: "@x/bad",
        loc: 800,
        functions: [fn("f", { cognitive: 80 })],
      }),
    ];
    const healths = new Map(files.map((f) => [f.path, computeFileHealth(f)]));
    const results = aggregateHealthByPackage(files, healths);
    expect(results[0]?.package).toBe("@x/bad");
  });
});

describe("calibrateThresholds", () => {
  /** cyclomatic が 1..n のファイルを n 個作る（1 ファイル 1 関数） */
  function ramp(n: number, key: "cyclomatic" | "cognitive" | "params") {
    return Array.from({ length: n }, (_, i) =>
      file(`f${String(i)}.ts`, {
        loc: i + 1,
        functions: [fn(`fn${String(i)}`, { [key]: i + 1 })],
      }),
    );
  }

  it("ファイルごとの最悪関数を母集団にする（全関数を並べない）", () => {
    // 自明な関数を大量に持つファイルが 1 つと、複雑な関数を持つファイルが 19。
    // 全関数を母集団にすると自明な関数に引きずられて閾値が下限に張り付く。
    const noisy = file("noisy.ts", {
      functions: Array.from({ length: 500 }, (_, i) =>
        fn(`t${String(i)}`, { cyclomatic: 1 }),
      ),
    });
    const complex = Array.from({ length: 19 }, (_, i) =>
      file(`c${String(i)}.ts`, { functions: [fn("c", { cyclomatic: 40 })] }),
    );
    const t = calibrateThresholds([noisy, ...complex], 0.5);
    expect(t.cyclomatic).toBeGreaterThan(DEFAULT_THRESHOLDS.cyclomatic);
  });

  it("単純なリポジトリでも下限より下がらない", () => {
    // p95 が 2 にしかならない分布。ここを閾値にするとゲートがノイズになる
    const t = calibrateThresholds(ramp(100, "cyclomatic"), 0.02);
    expect(t.cyclomatic).toBe(8);
  });

  it("複雑なリポジトリでも上限より上がらない", () => {
    const huge = Array.from({ length: 20 }, (_, i) =>
      file(`h${String(i)}.ts`, {
        loc: 99999,
        functions: [fn("h", { cyclomatic: 999, cognitive: 999, params: 99 })],
      }),
    );
    const t = calibrateThresholds(huge, 0.95);
    expect(t.cyclomatic).toBe(30);
    expect(t.cognitive).toBe(45);
    expect(t.fileLoc).toBe(1200);
    expect(t.arguments).toBe(8);
  });

  it("関数が 1 つも無ければ既定値のまま", () => {
    const t = calibrateThresholds([file("empty.ts", { loc: 10 })], 0.95);
    expect(t.cyclomatic).toBe(DEFAULT_THRESHOLDS.cyclomatic);
    expect(t.cognitive).toBe(DEFAULT_THRESHOLDS.cognitive);
  });

  it("百分位を上げるほど閾値は緩くなる", () => {
    // 上限 45 に張り付かない範囲で比べる
    const files = ramp(60, "cognitive");
    const p50 = calibrateThresholds(files, 0.5).cognitive;
    const p95 = calibrateThresholds(files, 0.95).cognitive;
    expect(p95).toBeGreaterThan(p50);
  });
});
