import { describe, expect, it } from "vite-plus/test";
import { computeChangePattern } from "../src/core/metrics/change-pattern.js";
import type { GitCommit, GitHistory } from "../src/core/git/types.js";

/**
 * Every expectation below is hand-derived from the definitions in
 * change-pattern.ts — the same executable-spec discipline as
 * benchmarks/decision-value/fixture.mjs. If a definition changes, re-derive;
 * do not patch until green.
 */

function commit(
  hash: string,
  date: string,
  paths: string[],
  isLarge = false,
): GitCommit {
  return {
    hash,
    date,
    authorName: "A",
    authorEmail: "a@x.com",
    subject: hash,
    files: paths.map((path) => ({ path, added: 1, deleted: 0 })),
    isBot: false,
    isFormatOnly: false,
    isIgnored: false,
    isLarge,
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
      largeChangesets: commits.filter((c) => c.isLarge).length,
    },
    shallow: false,
    since: "2026-01-01",
    until: null,
    windowCommits: null,
  };
}

const resolvePackage = (path: string): string | null => {
  if (path.startsWith("packages/a/")) return "a";
  if (path.startsWith("packages/b/")) return "b";
  return null;
};

describe("computeChangePattern", () => {
  // Chronological order c1..c6; GitHistory carries commits newest-first.
  const chronological = [
    commit("c1", "2026-01-05T10:00:00+09:00", [
      "packages/a/x.ts",
      "packages/a/y.ts",
    ]),
    commit("c2", "2026-01-20T10:00:00+09:00", [
      "packages/a/x.ts",
      "packages/b/z.ts",
    ]),
    commit("c3", "2026-02-10T10:00:00+09:00", ["packages/a/x.ts"]),
    commit(
      "c4",
      "2026-03-01T10:00:00+09:00",
      ["packages/a/x.ts", "packages/b/z.ts", "root.ts", "packages/b/only.ts"],
      true,
    ),
    commit("c5", "2026-03-15T10:00:00+09:00", ["root.ts"]),
    // Rename normalization can produce the same path twice in one commit.
    commit("c6", "2026-04-02T10:00:00+09:00", [
      "packages/a/y.ts",
      "packages/a/y.ts",
    ]),
  ];
  const h = history([...chronological].reverse());
  const { files, context } = computeChangePattern(h, resolvePackage);

  it("counts occupied intrinsic-time slices per file", () => {
    // 6 commits -> decileCount 6, one slice per commit; occupancy is the
    // number of distinct commits' slices the file appears in.
    expect(files.get("packages/a/x.ts")?.activeDeciles).toBe(4); // c1..c4
    expect(files.get("packages/a/y.ts")?.activeDeciles).toBe(2); // c1, c6
    expect(files.get("root.ts")?.activeDeciles).toBe(2); // c4, c5
    expect(files.get("packages/b/only.ts")?.activeDeciles).toBe(1); // c4
  });

  it("measures recency in change units since the last touch", () => {
    // Chronological indexes 0..5; recency = 5 - last touched index.
    expect(files.get("packages/a/y.ts")?.recencyIndex).toBe(0); // c6 (idx 5)
    expect(files.get("root.ts")?.recencyIndex).toBe(1); // c5 (idx 4)
    expect(files.get("packages/a/x.ts")?.recencyIndex).toBe(2); // c4 (idx 3)
    expect(files.get("packages/b/only.ts")?.recencyIndex).toBe(2); // c4
  });

  it("takes the median co-changed file count over non-large commits", () => {
    // x: co-counts [1, 1, 0] (c4 is large and skipped) -> 1
    expect(files.get("packages/a/x.ts")?.coChangedFilesMedian).toBe(1);
    // y: [1, 0] -> 0.5 (duplicate path in c6 deduped to a solo change)
    expect(files.get("packages/a/y.ts")?.coChangedFilesMedian).toBe(0.5);
    expect(files.get("root.ts")?.coChangedFilesMedian).toBe(0);
  });

  it("counts partner packages and cross-package share", () => {
    const x = files.get("packages/a/x.ts");
    expect(x?.partnerPackages).toBe(1); // {b} via c2
    // c1 stays inside package a, c2 crosses to b, c3 is solo -> 1 of 3
    expect(x?.crossPackageShare).toBeCloseTo(1 / 3, 10);
    const y = files.get("packages/a/y.ts");
    expect(y?.partnerPackages).toBe(0);
    expect(y?.crossPackageShare).toBe(0);
    const z = files.get("packages/b/z.ts");
    expect(z?.crossPackageShare).toBe(1); // its one non-large commit crossed to a
  });

  it("reports large-changeset share and nulls when no sample remains", () => {
    expect(files.get("packages/a/x.ts")?.largeCommitShare).toBeCloseTo(
      0.25,
      10,
    );
    const only = files.get("packages/b/only.ts");
    expect(only?.commits).toBe(1);
    expect(only?.coChangedFilesMedian).toBeNull();
    expect(only?.crossPackageShare).toBeNull();
    expect(only?.largeCommitShare).toBe(1);
  });

  it("computes repository context", () => {
    expect(context.decileCount).toBe(6); // min(10, 6 commits)
    // non-large co-counts: c1 [1], c2 [1], c3 [0], c5 [0], c6 [0] -> median 0
    expect(context.repoCoChangedFilesMedian).toBe(0);
    expect(context.commits).toBe(6);
    expect(context.largeChangesets).toBe(1);
  });

  it("treats files outside packages as their own root bucket", () => {
    // root.ts co-changed only inside the large commit; its non-large commit is
    // solo, so no partners and no crossing.
    const root = files.get("root.ts");
    expect(root?.partnerPackages).toBe(0);
    expect(root?.crossPackageShare).toBe(0);
    expect(root?.largeCommitShare).toBeCloseTo(0.5, 10);
  });
});

describe("intrinsic-time bucketing above ten commits", () => {
  // 12 solo commits: decile(idx) = floor(idx * 10 / 12).
  const chronological = Array.from({ length: 12 }, (_, i) =>
    commit(
      `s${i}`,
      `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00+09:00`,
      i <= 1 ? ["burst.ts"] : ["steady.ts"],
    ),
  );
  const { files, context } = computeChangePattern(
    history([...chronological].reverse()),
    resolvePackage,
  );

  it("caps decileCount at ten and spreads twelve commits over it", () => {
    expect(context.decileCount).toBe(10);
    // steady.ts occupies indexes 2..11 -> deciles {1,2,3,4,5,5,6,7,8,9} = 9
    expect(files.get("steady.ts")?.activeDeciles).toBe(9);
    // burst.ts occupies indexes 0..1 -> both land in decile 0
    expect(files.get("burst.ts")?.activeDeciles).toBe(1);
    expect(files.get("steady.ts")?.recencyIndex).toBe(0); // idx 11 of 12
    expect(files.get("burst.ts")?.recencyIndex).toBe(10); // idx 1 of 12
  });
});
