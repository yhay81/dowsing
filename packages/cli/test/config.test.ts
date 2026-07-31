import { afterEach, describe, expect, it } from "vite-plus/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, loadConfig } from "../src/core/config.js";

const dirs: string[] = [];

async function fixture(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dowsing-config-"));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), content);
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true })));
});

describe("loadConfig", () => {
  it("設定ファイルが無ければ空の設定を返す（ゼロコンフィグ）", async () => {
    const dir = await fixture({});
    const loaded = await loadConfig(dir);
    expect(loaded.config).toEqual({});
    expect(loaded.path).toBeNull();
  });

  it("dowsing.config.mjs を読む", async () => {
    const dir = await fixture({
      "dowsing.config.mjs": `export default { complexity: "cognitive", since: "6 months ago" };\n`,
    });
    const loaded = await loadConfig(dir);
    expect(loaded.config.complexity).toBe("cognitive");
    expect(loaded.config.since).toBe("6 months ago");
    expect(loaded.path).toContain("dowsing.config.mjs");
  });

  it("TypeScript の設定ファイルをそのまま読む（Node の型ストリップ）", async () => {
    const dir = await fixture({
      "dowsing.config.ts": [
        "interface Shape { complexity: string }",
        'const config: Shape = { complexity: "cyclomatic" };',
        "export default config;",
      ].join("\n"),
    });
    const loaded = await loadConfig(dir);
    expect(loaded.config.complexity).toBe("cyclomatic");
  });

  it("ts を mjs より優先する（探索順）", async () => {
    const dir = await fixture({
      "dowsing.config.ts": `export default { since: "from ts" };\n`,
      "dowsing.config.mjs": `export default { since: "from mjs" };\n`,
    });
    expect((await loadConfig(dir)).config.since).toBe("from ts");
  });

  it("--config で明示したファイルを読む", async () => {
    const dir = await fixture({
      "custom.mjs": `export default { since: "custom" };\n`,
      "dowsing.config.mjs": `export default { since: "default" };\n`,
    });
    expect((await loadConfig(dir, "custom.mjs")).config.since).toBe("custom");
  });

  it("明示したファイルが無ければ失敗する（黙って既定に落ちない）", async () => {
    const dir = await fixture({});
    await expect(loadConfig(dir, "nope.mjs")).rejects.toThrow(
      /Config file not found/,
    );
  });

  it("知らないキーは打ち間違いとして弾く", async () => {
    const dir = await fixture({
      "dowsing.config.mjs": `export default { complexty: "cognitive" };\n`,
    });
    await expect(loadConfig(dir)).rejects.toThrow(/complexty/);
  });

  it("値が範囲外なら弾く", async () => {
    const dir = await fixture({
      "dowsing.config.mjs": `export default { coupling: { minDegree: 30 } };\n`,
    });
    await expect(loadConfig(dir)).rejects.toThrow(/minDegree/);
  });

  it("default export が無ければ何を書けばよいか示す", async () => {
    const dir = await fixture({
      "dowsing.config.mjs": `export const config = {};\n`,
    });
    await expect(loadConfig(dir)).rejects.toThrow(/default export/);
  });
});

describe("defineConfig", () => {
  it("渡したものをそのまま返す（型を付けるためだけの関数）", () => {
    const config = { complexity: "cognitive" } as const;
    expect(defineConfig(config)).toEqual(config);
  });
});
