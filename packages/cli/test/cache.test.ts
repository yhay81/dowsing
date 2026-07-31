import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildReportCached, computeCacheKey } from "../src/core/cache.js";
import { dowsingReportSchema } from "../src/core/model/schema.js";

let repo: string;

function git(args: string[]): void {
  execFileSync("git", args, { cwd: repo, encoding: "utf8" });
}

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "dowsing-cache-test-"));
  git(["init", "-b", "main"]);
  git(["config", "user.name", "Alice"]);
  git(["config", "user.email", "alice@example.com"]);
  await writeFile(
    join(repo, "package.json"),
    JSON.stringify({ name: "cache-fixture", version: "1.0.0" }),
  );
  await writeFile(join(repo, "a.ts"), "export const a = 1;\n");
  git(["add", "-A"]);
  git(["commit", "-m", "init"]);
});

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("buildReportCached", () => {
  it("2 回目はキャッシュを返し、内容は解析結果と一致する", async () => {
    const hits: string[] = [];
    const first = await buildReportCached(
      repo,
      { toolVersion: "0.0.0-test" },
      { onHit: (h) => hits.push(h.key) },
    );
    expect(hits).toHaveLength(0);

    const second = await buildReportCached(
      repo,
      { toolVersion: "0.0.0-test" },
      { onHit: (h) => hits.push(h.key) },
    );
    expect(hits).toHaveLength(1);
    expect(dowsingReportSchema.safeParse(second).success).toBe(true);
    expect(second.meta.generatedAt).toBe(first.meta.generatedAt);
  });

  it("作業ツリーが変わればキーが変わる（未コミットの編集で古い結果を返さない）", async () => {
    const before = await computeCacheKey(repo, { toolVersion: "0.0.0-test" });
    await appendFile(join(repo, "a.ts"), "export const a2 = 2;\n");
    const after = await computeCacheKey(repo, { toolVersion: "0.0.0-test" });
    expect(before).not.toBeNull();
    expect(after).not.toBe(before);

    // 同じファイルを続けて編集しても（git status の行は同じでも）キーは変わる
    await appendFile(join(repo, "a.ts"), "export const a3 = 3;\n");
    const again = await computeCacheKey(repo, { toolVersion: "0.0.0-test" });
    expect(again).not.toBe(after);

    git(["checkout", "--", "a.ts"]);
  });

  it("解析結果を変えるオプションはキーを変える", async () => {
    const loc = await computeCacheKey(repo, { complexity: "loc" });
    const cognitive = await computeCacheKey(repo, { complexity: "cognitive" });
    const since = await computeCacheKey(repo, {
      complexity: "loc",
      since: "3 months ago",
    });
    expect(loc).not.toBe(cognitive);
    expect(loc).not.toBe(since);
  });

  it("結果に影響しない引数（log / now）はキーを変えない", async () => {
    const plain = await computeCacheKey(repo, { toolVersion: "0.0.0-test" });
    const noisy = await computeCacheKey(repo, {
      toolVersion: "0.0.0-test",
      now: new Date("2020-01-01T00:00:00.000Z"),
      log: () => {},
    });
    expect(noisy).toBe(plain);
  });

  it("noCache ではキャッシュを読まない", async () => {
    await buildReportCached(repo, { toolVersion: "0.0.0-test" });
    const hits: string[] = [];
    await buildReportCached(
      repo,
      { toolVersion: "0.0.0-test" },
      { noCache: true, onHit: (h) => hits.push(h.key) },
    );
    expect(hits).toHaveLength(0);
  });

  it("refresh はキャッシュを無視して測り直す", async () => {
    await buildReportCached(repo, { toolVersion: "0.0.0-test" });
    const hits: string[] = [];
    const refreshed = await buildReportCached(
      repo,
      { toolVersion: "0.0.0-test" },
      { refresh: true, onHit: (h) => hits.push(h.key) },
    );
    expect(hits).toHaveLength(0);

    // 書き直されているので、次の読み取りは新しい結果を返す
    const next = await buildReportCached(repo, { toolVersion: "0.0.0-test" });
    expect(next.meta.generatedAt).toBe(refreshed.meta.generatedAt);
  });

  it("git がない場所ではキャッシュせず解析だけ行う", async () => {
    const plain = await mkdtemp(join(tmpdir(), "dowsing-cache-nogit-"));
    try {
      await writeFile(
        join(plain, "package.json"),
        JSON.stringify({ name: "nogit", version: "1.0.0" }),
      );
      expect(await computeCacheKey(plain, {})).toBeNull();
      const report = await buildReportCached(plain, {
        toolVersion: "0.0.0-test",
      });
      expect(dowsingReportSchema.safeParse(report).success).toBe(true);
    } finally {
      await rm(plain, { recursive: true, force: true });
    }
  });
});
