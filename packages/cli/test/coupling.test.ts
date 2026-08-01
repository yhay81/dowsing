import { describe, expect, it } from "vite-plus/test";
import {
  computeFileCoupling,
  computePackageCoupling,
} from "../src/core/metrics/coupling.js";
import { classifyPackageCoupling } from "../src/core/metrics/hidden-coupling.js";
import type { GitHistory, GitCommit } from "../src/core/git/types.js";
import type { PackageGraph } from "../src/core/graph/package-graph.js";

const byName = (a: string | undefined, b: string | undefined): number =>
  (a ?? "").localeCompare(b ?? "");

function commit(hash: string, paths: string[]): GitCommit {
  return {
    hash,
    date: "2026-01-01T00:00:00+09:00",
    authorName: "A",
    authorEmail: "a@x.com",
    subject: hash,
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

describe("computeFileCoupling", () => {
  it("Tornhill 方式: degree = 2|A∩B| / (|A|+|B|)", () => {
    // a と b は 6 回共変更、a は単独で 2 回変更 → |A|=8, |B|=6, shared=6
    const commits = [
      ...Array.from({ length: 6 }, (_, i) => commit(`c${i}`, ["a.ts", "b.ts"])),
      commit("solo1", ["a.ts", "z.ts"]),
      commit("solo2", ["a.ts", "z.ts"]),
    ];
    const result = computeFileCoupling(history(commits), { minShared: 5 });
    const pair = result.pairs.find((p) => p.a === "a.ts" && p.b === "b.ts");
    expect(pair?.shared).toBe(6);
    expect(pair?.revisionsA).toBe(8);
    expect(pair?.revisionsB).toBe(6);
    expect(pair?.degree).toBeCloseTo((2 * 6) / (8 + 6));
    expect(pair?.confidenceAtoB).toBeCloseTo(6 / 8);
    expect(pair?.confidenceBtoA).toBeCloseTo(1);
  });

  it("フィルタ: 最小共有・最小リビジョン・最小結合度で足切りする", () => {
    const commits = Array.from({ length: 4 }, (_, i) =>
      commit(`x${i}`, ["a.ts", "b.ts"]),
    );
    // shared=4 は既定の minShared=5 未満 → 除外
    expect(computeFileCoupling(history(commits)).pairs).toHaveLength(0);
    // 閾値を下げれば出る
    expect(
      computeFileCoupling(history(commits), {
        minShared: 3,
        minRevisions: 3,
      }).pairs,
    ).toHaveLength(1);
  });

  it("単独変更のコミットもリビジョン数に数える（degree の分母）", () => {
    // 回帰テスト: 単独コミットを落とすと |A| が過小になり degree が過大評価される。
    // a と b は 6 回共変更、a はさらに単独で 6 回変更 → |A|=12, |B|=6
    const commits = [
      ...Array.from({ length: 6 }, (_, i) => commit(`s${i}`, ["a.ts", "b.ts"])),
      ...Array.from({ length: 6 }, (_, i) => commit(`solo${i}`, ["a.ts"])),
    ];
    const result = computeFileCoupling(history(commits), { minDegree: 0 });
    const pair = result.pairs.find((p) => p.a === "a.ts" && p.b === "b.ts");
    expect(pair?.revisionsA).toBe(12);
    expect(pair?.revisionsB).toBe(6);
    expect(pair?.degree).toBeCloseTo((2 * 6) / 18); // 0.667、単独を落とすと 1.0 になってしまう
  });

  it("package 粒度でも単独パッケージのコミットを分母に含める", () => {
    const packageOfPath = (p: string): string | null =>
      p.startsWith("a/") ? "@x/a" : p.startsWith("b/") ? "@x/b" : null;
    const commits = [
      ...Array.from({ length: 6 }, (_, i) =>
        commit(`s${i}`, ["a/f.ts", "b/f.ts"]),
      ),
      ...Array.from({ length: 6 }, (_, i) => commit(`solo${i}`, ["a/g.ts"])),
    ];
    const result = computePackageCoupling(history(commits), packageOfPath, {
      minDegree: 0,
    });
    expect(result.revisions.get("@x/a")).toBe(12);
    expect(result.pairs[0]?.degree).toBeCloseTo((2 * 6) / 18);
  });

  it("巨大 changeset は coupling から除外し件数を報告する", () => {
    const big = commit(
      "big",
      Array.from({ length: 60 }, (_, i) => `f${i}.ts`),
    );
    const commits = [
      big,
      ...Array.from({ length: 5 }, (_, i) => commit(`s${i}`, ["a.ts", "b.ts"])),
    ];
    const result = computeFileCoupling(history(commits));
    expect(result.excludedLargeChangesets).toBe(1);
    // 巨大 changeset 内のペアは数えられていない
    expect(result.pairs.every((p) => !p.a.startsWith("f"))).toBe(true);
  });
});

describe("computePackageCoupling + classifyPackageCoupling", () => {
  const packageOfPath = (path: string): string | null => {
    if (path.startsWith("packages/ui/")) return "@x/ui";
    if (path.startsWith("packages/api/")) return "@x/api";
    if (path.startsWith("packages/core/")) return "@x/core";
    return null;
  };

  const commits = [
    // ui と api は依存がないのに 6 回共変更 → 隠れた結合
    ...Array.from({ length: 6 }, (_, i) =>
      commit(`h${i}`, ["packages/ui/a.ts", "packages/api/b.ts"]),
    ),
    // api と core は依存があり 6 回共変更 → 自明
    ...Array.from({ length: 6 }, (_, i) =>
      commit(`o${i}`, ["packages/api/c.ts", "packages/core/d.ts"]),
    ),
  ];

  const graph: PackageGraph = {
    nodes: ["@x/api", "@x/core", "@x/ui"],
    edges: [
      {
        from: "@x/api",
        to: "@x/core",
        declared: true,
        imported: true,
        importingFiles: 3,
        typeOnly: false,
      },
    ],
    has: (from, to) =>
      (from === "@x/api" && to === "@x/core") ||
      (from === "@x/core" && to === "@x/api"),
  };

  it("パッケージ粒度で共変更を数える", () => {
    const result = computePackageCoupling(history(commits), packageOfPath);
    expect(result.pairs).toHaveLength(2);
    // @x/api は両ペアに現れるので 12 リビジョン、ui / core は 6
    // degree = 2·6 / (6 + 12) = 0.667
    expect(result.pairs.every((p) => p.shared === 6)).toBe(true);
    expect(result.pairs.every((p) => Math.abs(p.degree - 2 / 3) < 1e-9)).toBe(
      true,
    );
    expect(result.revisions.get("@x/api")).toBe(12);
  });

  it("依存グラフに辺がないものを hidden として分類する", () => {
    const result = computePackageCoupling(history(commits), packageOfPath);
    const classified = classifyPackageCoupling(result, graph);

    const hidden = classified.hidden;
    expect(hidden).toHaveLength(1);
    // 順序は保証されないので比較前に整列する（要素は string）
    expect([hidden[0]?.a, hidden[0]?.b].sort(byName)).toEqual([
      "@x/api",
      "@x/ui",
    ]);
    expect(hidden[0]?.dependencyDirection).toBeNull();

    const obvious = classified.edges.find((e) => e.kind === "obvious");
    expect([obvious?.a, obvious?.b].sort(byName)).toEqual([
      "@x/api",
      "@x/core",
    ]);
    expect(obvious?.dependencyDirection).toBe("a->b");
  });

  it("型のみの依存は type-only として区別する", () => {
    const typeOnlyGraph: PackageGraph = {
      ...graph,
      edges: [
        {
          from: "@x/api",
          to: "@x/core",
          declared: true,
          imported: true,
          importingFiles: 1,
          typeOnly: true,
        },
      ],
    };
    const result = computePackageCoupling(history(commits), packageOfPath);
    const classified = classifyPackageCoupling(result, typeOnlyGraph);
    expect(
      classified.edges.find((e) => e.a === "@x/api" && e.b === "@x/core")?.kind,
    ).toBe("type-only");
  });
});

describe("limit による打ち切り", () => {
  /** n 個のファイルが毎回まとめて変わる = n*(n-1)/2 組が全部結合する */
  function fullyCoupled(n: number, revisions = 6) {
    const files = Array.from({ length: n }, (_, i) => `f${String(i)}.ts`);
    return Array.from({ length: revisions }, (_, i) => commit(`c${i}`, files));
  }

  it("totalPairs は打ち切り前の件数を保持する", () => {
    // 10 ファイル → 45 組。limit 5 で切っても「45 組あった」ことは残す。
    // 「5 件見つかった」と「5 件で打ち切った」を区別できないと、
    // 網羅したかのように読めてしまう
    const result = computeFileCoupling(history(fullyCoupled(10)), { limit: 5 });
    expect(result.pairs).toHaveLength(5);
    expect(result.totalPairs).toBe(45);
  });

  it("打ち切りが起きなければ totalPairs と pairs.length は一致する", () => {
    const result = computeFileCoupling(history(fullyCoupled(4)), {
      limit: 500,
    });
    expect(result.totalPairs).toBe(6);
    expect(result.pairs).toHaveLength(6);
  });

  it("打ち切っても残るのは degree の高い順（先頭が落ちない）", () => {
    const result = computeFileCoupling(history(fullyCoupled(10)), { limit: 5 });
    const degrees = result.pairs.map((p) => p.degree);
    expect(degrees).toEqual([...degrees].sort((a, b) => b - a));
  });
});
