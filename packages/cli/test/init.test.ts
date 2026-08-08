import { afterEach, describe, expect, it } from "vite-plus/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInit } from "../src/init.js";

const dirs: string[] = [];

async function fixture(files: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dowsing-init-"));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), content);
  }
  return dir;
}

async function agentsMd(dir: string): Promise<string> {
  return readFile(join(dir, "AGENTS.md"), "utf8");
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true })));
});

describe("runInit", () => {
  it("AGENTS.md が無ければ作る", async () => {
    const dir = await fixture();
    await runInit({ cwd: dir });
    const content = await agentsMd(dir);
    expect(content).toContain("dowsing");
    expect(content).toContain("npx -y dowsing hotspots --json");
  });

  it("既存の AGENTS.md には追記し、元の内容を壊さない", async () => {
    const dir = await fixture({ "AGENTS.md": "# 既存\n\nテストは vitest。\n" });
    await runInit({ cwd: dir });
    const content = await agentsMd(dir);
    expect(content).toContain("# 既存");
    expect(content).toContain("テストは vitest。");
    expect(content).toContain("npx -y dowsing hotspots --json");
  });

  it("何度実行しても増えない（セクションを更新するだけ）", async () => {
    const dir = await fixture();
    await runInit({ cwd: dir });
    await runInit({ cwd: dir });
    await runInit({ cwd: dir });
    const content = await agentsMd(dir);
    expect(content.match(/<!-- dowsing -->/g)).toHaveLength(2);
    expect(content.match(/npx -y dowsing hotspots --json/g)).toHaveLength(1);
  });

  it("セクションの外を編集していても、そこは触らない", async () => {
    const dir = await fixture();
    await runInit({ cwd: dir });
    const edited = `${await agentsMd(dir)}\n## 自分で足した節\n\n残ってほしい。\n`;
    await writeFile(join(dir, "AGENTS.md"), edited);
    await runInit({ cwd: dir });
    const content = await agentsMd(dir);
    expect(content).toContain("## 自分で足した節");
    expect(content).toContain("残ってほしい。");
  });

  it("閉じマーカーが失われていたら、成功と偽らず落ちる", async () => {
    // 以前はここで「already up to date」と表示して何もしなかった。壊れたまま
    // 放置されるうえ、メッセージが嘘になる。どこまでが自分の領域か決められない
    // 以上、利用者のファイルを推測で切り詰めるより落ちるほうが正しい。
    const dir = await fixture({
      "AGENTS.md": "# Rules\n\n<!-- dowsing -->\n## Refactoring priorities\n",
    });
    await expect(runInit({ cwd: dir })).rejects.toThrow(/unterminated/);
    // 元の内容は保たれている
    expect(await agentsMd(dir)).toContain("# Rules");
  });

  it("--dry-run では書き込まない", async () => {
    const dir = await fixture();
    await runInit({ cwd: dir, dryRun: true });
    await expect(agentsMd(dir)).rejects.toThrow(/ENOENT/);
  });

  it("--file で追記先を変えられる", async () => {
    const dir = await fixture();
    await runInit({ cwd: dir, file: "CLAUDE.md" });
    const content = await readFile(join(dir, "CLAUDE.md"), "utf8");
    expect(content).toContain("npx -y dowsing hotspots --json");
    await expect(agentsMd(dir)).rejects.toThrow(/ENOENT/);
  });
});
