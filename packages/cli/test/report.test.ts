import { describe, expect, it } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { discoverWorkspace } from "../src/core/discover/workspace.js";
import { scanWorkspaceFiles } from "../src/core/ast/scan.js";
import { buildReport } from "../src/core/report.js";
import { dowsingReportSchema } from "../src/core/model/schema.js";

const here = dirname(fileURLToPath(import.meta.url));
const sampleRoot = join(here, "../../../examples/sample-monorepo");

describe("buildReport", () => {
  it("スキーマに適合した dowsing.json を生成する（git なし縮退モード）", async () => {
    const report = await buildReport(sampleRoot, {
      now: new Date("2026-07-31T00:00:00.000Z"),
      toolVersion: "0.0.0-test",
      skipGit: true,
    });
    expect(dowsingReportSchema.safeParse(report).success).toBe(true);
    expect(report.meta.git).toBeNull();
    expect(report.config.complexity).toBe("loc");

    // sample-monorepo の .ts が files に載る（d.ts なし・2 ファイル）
    expect(report.files.map((f) => f.path).sort()).toEqual([
      "packages/app/src/index.ts",
      "packages/lib/src/math.ts",
    ]);
    const math = report.files.find(
      (f) => f.path === "packages/lib/src/math.ts",
    );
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

  it("dowsing 自身に対して git 込みで完走する（統合スモーク）", async () => {
    const repoRoot = join(here, "../../..");
    const report = await buildReport(repoRoot, { since: "5 years ago" });
    expect(dowsingReportSchema.safeParse(report).success).toBe(true);
    expect(report.meta.git).not.toBeNull();
    expect(report.meta.git?.commitCount).toBeGreaterThanOrEqual(1);
    // 解析対象のどれかは churn を持つはず。
    // 特定のパスを書くと、ファイルを移動しただけでテストが落ちる
    // （移動直後は新しいパスにまだコミット履歴が無い）
    expect(report.files.some((f) => (f.churn?.commits ?? 0) >= 1)).toBe(true);
    // 何かしらの hotspot が正の score を持つ
    expect(report.files[0]?.hotspot.score).toBeGreaterThan(0);
  }, 30000);
});

describe("scanWorkspaceFiles", () => {
  it("削除済みで未コミットのファイルがあっても落ちない", async () => {
    // 回帰テスト: `git ls-files` はインデックス上のパスを返すため、
    // ファイルを消してコミットしていない状態だと存在しないパスが混ざる。
    const repo = await mkdtemp(join(tmpdir(), "dowsing-scan-test-"));
    try {
      const git = (args: string[]): void => {
        execFileSync("git", args, { cwd: repo, stdio: "ignore" });
      };
      git(["init", "-b", "main"]);
      git(["config", "user.name", "T"]);
      git(["config", "user.email", "t@x.com"]);
      await writeFile(
        join(repo, "package.json"),
        JSON.stringify({ name: "fixture" }),
      );
      await writeFile(join(repo, "kept.ts"), "export const a = 1;\n");
      await writeFile(join(repo, "removed.ts"), "export const b = 2;\n");
      git(["add", "-A"]);
      git(["commit", "-m", "init"]);

      // インデックスには残したままファイルだけ消す
      await rm(join(repo, "removed.ts"));

      const workspace = await discoverWorkspace(repo);
      const files = await scanWorkspaceFiles(workspace);
      expect(files.map((f) => f.path)).toEqual(["kept.ts"]);
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  }, 30000);
});
