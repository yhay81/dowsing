import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractJson } from "../src/executor.js";
import {
  detectScriptRunner,
  inferVerificationCommands,
  verifyWorkspace,
} from "../src/verify.js";
import { diffStat, inspectWorkingTree } from "../src/git-guard.js";
import { fixTarget } from "../src/fix.js";

let repo: string;

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" });
}

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "dowse-agent-test-"));
  git(["init", "-b", "main"]);
  git(["config", "user.name", "T"]);
  git(["config", "user.email", "t@x.com"]);
  await writeFile(
    join(repo, "package.json"),
    JSON.stringify({
      name: "fixture",
      scripts: { typecheck: "echo ok", test: "echo ok" },
    }),
  );
  await writeFile(join(repo, "a.ts"), "export const a = 1;\n");
  git(["add", "-A"]);
  git(["commit", "-m", "init"]);
}, 30000);

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("安全弁", () => {
  it("未コミットの変更があると fix を実行しない", async () => {
    await writeFile(join(repo, "a.ts"), "export const a = 2;\n");
    const report = await fixTarget({ rootDir: repo, target: "a.ts" });
    expect(report.outcome).toBe("aborted-dirty-tree");
    // エージェントは呼ばれていない
    expect(report.costUsd).toBeNull();
    expect(report.branch).toBeNull();

    // 後片付け
    git(["checkout", "--", "."]);
  });

  it("作業ツリーの状態を正しく検出する", async () => {
    const clean = await inspectWorkingTree(repo);
    expect(clean.clean).toBe(true);
    expect(clean.currentBranch).toBe("main");

    await writeFile(join(repo, "b.ts"), "export const b = 1;\n");
    const dirty = await inspectWorkingTree(repo);
    expect(dirty.clean).toBe(false);
    expect(dirty.dirtyFiles).toContain("b.ts");

    await rm(join(repo, "b.ts"));
  });

  it("変更量を計測できる（diff 上限の判定に使う）", async () => {
    await writeFile(
      join(repo, "a.ts"),
      "export const a = 1;\nexport const c = 3;\n",
    );
    const stat = await diffStat(repo);
    expect(stat.filesChanged).toBe(1);
    expect(stat.insertions).toBeGreaterThan(0);
    expect(stat.files).toContain("a.ts");
    git(["checkout", "--", "."]);
  });
});

describe("verifyWorkspace", () => {
  it("package.json から検証コマンドを推測する", () => {
    expect(
      inferVerificationCommands({ typecheck: "tsc", test: "vitest" }),
    ).toEqual({ typecheck: "typecheck", test: "test" });
    expect(
      inferVerificationCommands({ "type-check": "tsc", "test:unit": "v" }),
    ).toEqual({ typecheck: "type-check", test: "test:unit" });
    expect(inferVerificationCommands({ build: "x" })).toEqual({
      typecheck: null,
      test: null,
    });
  });

  it("検証コマンドが1つも無ければ passed にしない（安全側）", async () => {
    const bare = await mkdtemp(join(tmpdir(), "dowse-bare-"));
    await writeFile(
      join(bare, "package.json"),
      JSON.stringify({ name: "bare", scripts: {} }),
    );
    const result = await verifyWorkspace({ rootDir: bare });
    expect(result.typecheck).toBeNull();
    expect(result.tests).toBeNull();
    // 検証していないものを「合格」と報告してはいけない
    expect(result.passed).toBe(false);
    await rm(bare, { recursive: true, force: true });
  });
});

describe("detectScriptRunner", () => {
  // 検証は対象リポジトリの scripts をそのまま走らせるので、実行系を
  // 取り違えると検証自体が動かない
  async function fixture(files: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "dowse-runner-"));
    for (const [name, content] of Object.entries(files)) {
      await writeFile(join(dir, name), content);
    }
    return dir;
  }

  it("packageManager を最優先で見る", async () => {
    const dir = await fixture({
      "package.json": JSON.stringify({ packageManager: "bun@1.3.14" }),
      // 宣言と食い違うロックファイルがあっても宣言を採る
      "pnpm-lock.yaml": "",
    });
    expect(await detectScriptRunner(dir)).toBe("bun");
    await rm(dir, { recursive: true, force: true });
  });

  it("宣言が無ければロックファイルで判定する", async () => {
    const dir = await fixture({ "package.json": "{}", "bun.lock": "" });
    expect(await detectScriptRunner(dir)).toBe("bun");
    await rm(dir, { recursive: true, force: true });
  });

  it("手がかりが無ければ npm に倒す（Node に同梱されていて必ずある）", async () => {
    const dir = await fixture({ "package.json": "{}" });
    expect(await detectScriptRunner(dir)).toBe("npm");
    await rm(dir, { recursive: true, force: true });
  });
});

describe("extractJson", () => {
  it("コードフェンス付きの応答から JSON を取り出す", () => {
    const text = 'これが結果です:\n```json\n{"a": 1, "b": [2,3]}\n```\n以上';
    expect(extractJson(text)).toEqual({ a: 1, b: [2, 3] });
  });

  it("フェンスなしの応答からも取り出す", () => {
    expect(extractJson('前置き {"x": true} 後書き')).toEqual({ x: true });
  });

  it("JSON がなければ例外を投げる", () => {
    expect(() => extractJson("ただの文章")).toThrow(/JSON/);
  });
});
