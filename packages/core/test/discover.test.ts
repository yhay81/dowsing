import { describe, expect, it } from "vitest";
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

  it("dowse 自身（pnpm workspace）を発見できる", async () => {
    const ws = await discoverWorkspace(join(here, "../../.."));
    expect(ws.manager).toBe("pnpm");
    expect(ws.packages.length).toBeGreaterThanOrEqual(4);
    expect(ws.packages.map((p) => p.name)).toContain("@dowse/core");
  });

  it("ワークスペース定義がなければ単一パッケージとして扱う", async () => {
    const ws = await discoverWorkspace(join(sampleRoot, "packages/lib"));
    expect(ws.manager).toBe("single-package");
    expect(ws.packages).toHaveLength(1);
    expect(ws.packages[0]?.name).toBe("@sample/lib");
  });
});
