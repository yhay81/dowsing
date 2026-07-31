import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildReport } from "../src/report.js";
import { dowseReportSchema } from "../src/model/schema.js";

const here = dirname(fileURLToPath(import.meta.url));
const sampleRoot = join(here, "../../../examples/sample-monorepo");

describe("buildReport", () => {
  it("スキーマに適合した dowse.json を生成する（git なし縮退モード）", async () => {
    const report = await buildReport(sampleRoot, {
      now: new Date("2026-07-31T00:00:00.000Z"),
      toolVersion: "0.0.0-test",
      skipGit: true,
    });
    expect(dowseReportSchema.safeParse(report).success).toBe(true);
    expect(report.meta.git).toBeNull();
    expect(report.config.complexity).toBe("loc");

    // sample-monorepo の .ts が files に載る（d.ts なし・2 ファイル）
    expect(report.files.map((f) => f.path).sort()).toEqual([
      "packages/app/src/index.ts",
      "packages/lib/src/math.ts",
    ]);
    const math = report.files.find((f) => f.path === "packages/lib/src/math.ts");
    expect(math?.package).toBe("@sample/lib");
    expect(math?.loc).toBeGreaterThan(0);
    expect(math?.complexity.cyclomatic).toBeGreaterThanOrEqual(3); // add(1) + clamp(1+2)
    // git なしなので churn は null・score は 0
    expect(math?.churn).toBeNull();
    expect(math?.hotspot.score).toBe(0);

    // package 集約
    expect(report.packages.map((p) => p.package).sort()).toEqual([
      "@sample/app",
      "@sample/lib",
    ]);
  });

  it("dowse 自身に対して git 込みで完走する（統合スモーク）", async () => {
    const repoRoot = join(here, "../../..");
    const report = await buildReport(repoRoot, { since: "5 years ago" });
    expect(dowseReportSchema.safeParse(report).success).toBe(true);
    expect(report.meta.git).not.toBeNull();
    expect(report.meta.git?.commitCount).toBeGreaterThanOrEqual(1);
    // このテストファイル自身が churn を持つはず
    const self = report.files.find(
      (f) => f.path === "packages/core/test/report.test.ts",
    );
    expect(self?.churn?.commits).toBeGreaterThanOrEqual(1);
    // 何かしらの hotspot が正の score を持つ
    expect(report.files[0]?.hotspot.score).toBeGreaterThan(0);
  }, 30000);
});
