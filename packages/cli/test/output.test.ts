import { describe, expect, it } from "vite-plus/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureOutputDir, OUTPUT_DIR } from "../src/core/output.js";

describe("ensureOutputDir", () => {
  async function fixture(): Promise<string> {
    return mkdtemp(join(tmpdir(), "dowsing-output-"));
  }

  it(".dowsing/ を自己 ignore させる", async () => {
    // dowsing は解析対象のリポジトリに書き込む。ignore しないと初回実行が
    // 相手の git status を汚し、`git add .` で数 MB のキャッシュが入りうる。
    const root = await fixture();
    try {
      await ensureOutputDir(join(root, OUTPUT_DIR));
      expect(await readFile(join(root, OUTPUT_DIR, ".gitignore"), "utf8")).toBe(
        "*\n",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("入れ子（cache）から呼んでも .dowsing 直下に置く", async () => {
    const root = await fixture();
    try {
      await ensureOutputDir(join(root, OUTPUT_DIR, "cache"));
      expect(await readFile(join(root, OUTPUT_DIR, ".gitignore"), "utf8")).toBe(
        "*\n",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("既存の .gitignore は上書きしない", async () => {
    const root = await fixture();
    try {
      await ensureOutputDir(join(root, OUTPUT_DIR));
      await writeFile(join(root, OUTPUT_DIR, ".gitignore"), "# mine\n");
      await ensureOutputDir(join(root, OUTPUT_DIR));
      expect(await readFile(join(root, OUTPUT_DIR, ".gitignore"), "utf8")).toBe(
        "# mine\n",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("たまたま .dowsing 配下にあるリポジトリの外へは書かない", async () => {
    // 祖先まで遡って一致させると、`~/.dowsing/myrepo` に置かれたリポジトリで
    // 自分の持ち物でない場所に .gitignore を書いてしまう。
    const root = await fixture();
    try {
      await ensureOutputDir(join(root, OUTPUT_DIR, "myrepo", "reports"));
      await expect(
        readFile(join(root, OUTPUT_DIR, ".gitignore"), "utf8"),
      ).rejects.toThrow(/ENOENT/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("--out で指定された利用者のディレクトリには書かない", async () => {
    // 相手のパスに勝手に .gitignore を置いてはいけない
    const root = await fixture();
    try {
      await ensureOutputDir(join(root, "reports"));
      await expect(
        readFile(join(root, "reports", ".gitignore"), "utf8"),
      ).rejects.toThrow(/ENOENT/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
