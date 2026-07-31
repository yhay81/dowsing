import { describe, expect, it } from "vite-plus/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { discoverWorkspace } from "../src/discover/workspace.js";

const here = dirname(fileURLToPath(import.meta.url));
const sampleRoot = join(here, "../../../examples/sample-monorepo");

describe("discoverWorkspace", () => {
  it("pnpm workspace のパッケージを発見する", async () => {
    const ws = await discoverWorkspace(sampleRoot);
    expect(ws.manager).toBe("pnpm");
    expect(ws.tools.turborepo).toBe(true);
    expect(ws.tools.nx).toBe(false);
    expect(ws.packages.map((p) => p.name)).toEqual([
      "@sample/app",
      "@sample/lib",
    ]);
    const app = ws.packages[0];
    expect(app?.relDir).toBe("packages/app");
    expect(app?.hasTsconfig).toBe(true);
    expect(app?.private).toBe(true);
  });

  it("dowse 自身（bun workspace + Vite+）を発見できる", async () => {
    const ws = await discoverWorkspace(join(here, "../../.."));
    // bun は npm/yarn と同じ package.json#workspaces を使うので、
    // ロックファイルか packageManager でしか区別できない
    expect(ws.manager).toBe("bun");
    expect(ws.tools.vitePlus).toBe(true);
    expect(ws.tools.turborepo).toBe(false);
    expect(ws.packages.length).toBeGreaterThanOrEqual(4);
    expect(ws.packages.map((p) => p.name)).toContain("@dowse/core");
  });

  it("packageManager が無くても bun.lock があれば bun と判定する", async () => {
    // 多くのリポジトリは packageManager を書かないので、ロックファイル経由の
    // 判定が実際には主経路になる
    const repo = await mkdtemp(join(tmpdir(), "dowse-bun-"));
    try {
      await writeFile(
        join(repo, "package.json"),
        JSON.stringify({ name: "fixture", workspaces: ["packages/*"] }),
      );
      await writeFile(join(repo, "bun.lock"), "");
      const ws = await discoverWorkspace(repo);
      expect(ws.manager).toBe("bun");
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });

  it("ワークスペース定義がなければ単一パッケージとして扱う", async () => {
    const ws = await discoverWorkspace(join(sampleRoot, "packages/lib"));
    expect(ws.manager).toBe("single-package");
    expect(ws.packages).toHaveLength(1);
    expect(ws.packages[0]?.name).toBe("@sample/lib");
  });
});
