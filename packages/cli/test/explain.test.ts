import { describe, expect, it } from "vite-plus/test";
import { explainCoupling } from "../src/core/metrics/explain.js";
import { resolveTarget } from "../src/core/explain-target.js";
import type { GitCommit, GitHistory } from "../src/core/git/types.js";

function commit(hash: string, paths: string[], subject = hash): GitCommit {
  return {
    hash: `${hash}0000000`,
    date: `2026-0${(Number(hash.slice(-1)) % 9) + 1}-01T00:00:00+09:00`,
    authorName: "Alice",
    authorEmail: "alice@example.com",
    subject,
    files: paths.map((path) => ({ path, added: 1, deleted: 0 })),
    isBot: false,
    isFormatOnly: false,
    isIgnored: false,
    isLarge: paths.length > 50,
  };
}

function history(commits: GitCommit[]): GitHistory {
  return {
    commits,
    exclusions: {
      merges: 0,
      bots: 0,
      formatOnly: 0,
      ignoreRevs: 0,
      largeChangesets: 0,
    },
    shallow: false,
    since: "2020-01-01",
    until: null,
    windowCommits: null,
  };
}

const inA = (p: string): boolean => p.startsWith("apps/a/");
const inB = (p: string): boolean => p.startsWith("apps/b/");

describe("explainCoupling", () => {
  const commits = [
    commit("c1", ["apps/a/nav.tsx", "apps/b/nav.tsx"], "feat: ナビ更新"),
    commit("c2", ["apps/a/nav.tsx", "apps/b/nav.tsx"], "fix: ナビのリンク"),
    commit("c3", ["apps/a/nav.tsx", "apps/b/footer.tsx"], "chore: レイアウト"),
    commit("c4", ["apps/a/only.tsx"], "feat: a のみ"),
    commit("c5", ["apps/b/only.tsx"], "feat: b のみ"),
  ];

  it("最も一緒に変わるファイルの組を頻度順に返す", () => {
    const result = explainCoupling(
      history(commits),
      "apps/a",
      "apps/b",
      inA,
      inB,
    );
    expect(result.sharedCommits).toBe(3);
    expect(result.revisionsA).toBe(4);
    expect(result.revisionsB).toBe(4);
    expect(result.degree).toBeCloseTo((2 * 3) / 8);

    expect(result.filePairs[0]).toEqual({
      fileA: "apps/a/nav.tsx",
      fileB: "apps/b/nav.tsx",
      shared: 2,
    });
    expect(result.filePairs[1]).toEqual({
      fileA: "apps/a/nav.tsx",
      fileB: "apps/b/footer.tsx",
      shared: 1,
    });
  });

  it("関与ファイルと代表コミットを返す", () => {
    const result = explainCoupling(
      history(commits),
      "apps/a",
      "apps/b",
      inA,
      inB,
    );
    expect(result.topFilesA[0]).toEqual({ path: "apps/a/nav.tsx", commits: 3 });
    expect(result.topFilesB.map((f) => f.path)).toEqual([
      "apps/b/nav.tsx",
      "apps/b/footer.tsx",
    ]);
    // 共変更していないコミットは含まない
    expect(result.commits).toHaveLength(3);
    expect(result.commits[0]?.subject).toBe("feat: ナビ更新");
    expect(result.commits[0]?.filesA).toEqual(["apps/a/nav.tsx"]);
  });

  it("巨大 changeset は coupling 同様に除外する", () => {
    const big = commit("big", [
      ...Array.from({ length: 30 }, (_, i) => `apps/a/f${i}.ts`),
      ...Array.from({ length: 30 }, (_, i) => `apps/b/f${i}.ts`),
    ]);
    const result = explainCoupling(
      history([big, ...commits]),
      "apps/a",
      "apps/b",
      inA,
      inB,
    );
    expect(result.sharedCommits).toBe(3); // 巨大コミットは数えない
  });

  it("共変更がない場合も破綻しない", () => {
    const result = explainCoupling(
      history([commit("x", ["apps/a/only.tsx"])]),
      "apps/a",
      "apps/b",
      inA,
      inB,
    );
    expect(result.sharedCommits).toBe(0);
    expect(result.degree).toBe(0);
    expect(result.filePairs).toEqual([]);
  });
});

describe("resolveTarget", () => {
  const packages = new Set(["@x/ui"]);
  const paths = new Set(["packages/ui/src/index.ts"]);
  const packageOfPath = (p: string): string | null =>
    p.startsWith("packages/ui/") ? "@x/ui" : null;

  it("パッケージ名を最優先で解決する", () => {
    const t = resolveTarget("@x/ui", packages, paths, packageOfPath);
    expect(t.kind).toBe("package");
    expect(t.match("packages/ui/src/a.ts")).toBe(true);
    expect(t.match("packages/api/src/a.ts")).toBe(false);
  });

  it("既知のファイルパスは完全一致で解決する", () => {
    const t = resolveTarget(
      "packages/ui/src/index.ts",
      packages,
      paths,
      packageOfPath,
    );
    expect(t.kind).toBe("file");
    expect(t.match("packages/ui/src/index.ts")).toBe(true);
    expect(t.match("packages/ui/src/other.ts")).toBe(false);
  });

  it("それ以外はディレクトリ前方一致（./ と末尾 / を正規化）", () => {
    const t = resolveTarget("./packages/ui/", packages, paths, packageOfPath);
    expect(t.kind).toBe("prefix");
    expect(t.match("packages/ui/src/a.ts")).toBe(true);
    expect(t.match("packages/ui-kit/src/a.ts")).toBe(false);
  });
});
