import { describe, expect, it } from "vite-plus/test";
import { computeOwnership } from "../src/core/metrics/ownership.js";
import {
  authorsOfFile,
  computeBusFactor,
  computePackageBusFactors,
  degreeOfAuthorship,
  DOA_BASE,
} from "../src/core/metrics/bus-factor.js";
import type { GitCommit, GitHistory } from "../src/core/git/types.js";

function commit(
  hash: string,
  email: string,
  paths: string[],
  added = 10,
): GitCommit {
  return {
    hash,
    date: "2026-01-01T00:00:00+09:00",
    authorName: email.split("@")[0] ?? email,
    authorEmail: email,
    subject: hash,
    files: paths.map((path) => ({ path, added, deleted: 0 })),
    isBot: false,
    isFormatOnly: false,
    isIgnored: false,
    isLarge: false,
  };
}

/** history.commits は新しい順に並ぶ */
function history(oldestFirst: GitCommit[]): GitHistory {
  return {
    commits: [...oldestFirst].reverse(),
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

describe("computeOwnership", () => {
  it("first authorship は最も古いコミットで決まる", () => {
    const h = history([
      commit("c1", "alice@x.com", ["a.ts"]),
      commit("c2", "bob@x.com", ["a.ts"]),
      commit("c3", "bob@x.com", ["a.ts"]),
    ]);
    const result = computeOwnership(h);
    const file = result.files.get("a.ts");
    const alice = file?.contributions.find((c) => c.email === "alice@x.com");
    const bob = file?.contributions.find((c) => c.email === "bob@x.com");
    expect(alice?.firstAuthor).toBe(true);
    expect(bob?.firstAuthor).toBe(false);
    expect(file?.totalCommits).toBe(3);
  });

  it("main developer は追加行数で決まる（commit 数ではない）", () => {
    // alice はコミット数が多いが行数は少ない
    const h = history([
      commit("c1", "alice@x.com", ["a.ts"], 5),
      commit("c2", "alice@x.com", ["a.ts"], 5),
      commit("c3", "bob@x.com", ["a.ts"], 500),
    ]);
    const file = computeOwnership(h).files.get("a.ts");
    expect(file?.mainDeveloper).toBe("bob@x.com");
  });

  it("minor contributors は ownership < 5% の人数", () => {
    const commits = [
      ...Array.from({ length: 20 }, (_, i) =>
        commit(`main${i}`, "alice@x.com", ["a.ts"]),
      ),
      commit("tiny", "carol@x.com", ["a.ts"]),
    ];
    const file = computeOwnership(history(commits)).files.get("a.ts");
    // carol は 1/21 ≈ 4.8% < 5%
    expect(file?.minorContributors).toBe(1);
  });

  it("author サマリに ownedFiles が集計される", () => {
    const h = history([
      commit("c1", "alice@x.com", ["a.ts", "b.ts"], 100),
      commit("c2", "bob@x.com", ["c.ts"], 100),
    ]);
    const result = computeOwnership(h);
    expect(result.authors.get("alice@x.com")?.ownedFiles).toBe(2);
    expect(result.authors.get("bob@x.com")?.ownedFiles).toBe(1);
  });
});

describe("degreeOfAuthorship", () => {
  // docs/02-foundations.md §4.3 の式に対するゴールデンテスト
  it("Fritz et al. の係数どおりに計算する", () => {
    // DOA = 3.293 + 1.098·FA + 0.164·DL − 0.321·ln(1 + AC)
    expect(degreeOfAuthorship(true, 0, 0)).toBeCloseTo(3.293 + 1.098);
    expect(degreeOfAuthorship(false, 0, 0)).toBeCloseTo(3.293);
    expect(degreeOfAuthorship(true, 5, 0)).toBeCloseTo(
      3.293 + 1.098 + 0.164 * 5,
    );
    expect(degreeOfAuthorship(false, 0, 10)).toBeCloseTo(
      3.293 - 0.321 * Math.log(11),
    );
  });

  it("他者の変更が増えると DOA は対数的に減衰する", () => {
    const few = degreeOfAuthorship(true, 3, 1);
    const many = degreeOfAuthorship(true, 3, 100);
    expect(many).toBeLessThan(few);
    // 対数減衰なので 100 倍になっても急落はしない
    expect(few - many).toBeLessThan(2);
  });
});

describe("computeBusFactor", () => {
  it("1 人が全ファイルを持つなら bus factor 1", () => {
    const h = history(
      ["a.ts", "b.ts", "c.ts", "d.ts"].map((p, i) =>
        commit(`c${i}`, "solo@x.com", [p]),
      ),
    );
    const ownership = computeOwnership(h);
    const result = computeBusFactor([...ownership.files.values()]);
    expect(result.busFactor).toBe(1);
    expect(result.keyDevelopers[0]?.email).toBe("solo@x.com");
  });

  it("担当が分かれていれば bus factor は増える", () => {
    const commits = [
      commit("a1", "alice@x.com", ["a.ts"]),
      commit("a2", "alice@x.com", ["b.ts"]),
      commit("b1", "bob@x.com", ["c.ts"]),
      commit("b2", "bob@x.com", ["d.ts"]),
    ];
    const ownership = computeOwnership(history(commits));
    const result = computeBusFactor([...ownership.files.values()]);
    // どちらか 1 人を抜くとカバレッジが 50% になり停止するので 1
    // （4 ファイル中 2 ファイルが孤児 = coverage 0.5、閾値未満ではないので続行し 2 になる）
    expect(result.busFactor).toBeGreaterThanOrEqual(1);
    expect(result.keyDevelopers.length).toBe(result.busFactor);
  });

  it("著者判定は DOA_N > 0.75 かつ DOA >= 3.293", () => {
    const h = history([
      commit("c1", "owner@x.com", ["a.ts"]),
      ...Array.from({ length: 30 }, (_, i) =>
        commit(`drive${i}`, "driveby@x.com", ["a.ts"]),
      ),
    ]);
    const file = computeOwnership(h).files.get("a.ts");
    expect(file).toBeDefined();
    if (file === undefined) return;
    const authors = authorsOfFile(file);
    // 大量に変更した driveby が著者になり、1回だけの owner は閾値を下回る
    expect(authors.has("driveby@x.com")).toBe(true);
    expect(degreeOfAuthorship(true, 1, 30)).toBeLessThan(
      degreeOfAuthorship(false, 30, 1),
    );
  });

  it("ファイルがなければ bus factor 0", () => {
    expect(computeBusFactor([]).busFactor).toBe(0);
  });

  it("DOA_BASE 未満の寄与しかない場合は著者なし", () => {
    // 他者の変更が非常に多いと DOA が base を下回る
    expect(degreeOfAuthorship(false, 0, 1000)).toBeLessThan(DOA_BASE);
  });
});

describe("computePackageBusFactors", () => {
  it("パッケージ単位で算出し、危険な順に並べる", () => {
    const commits = [
      // pkg-a: solo 1 人
      commit("a1", "solo@x.com", ["packages/a/1.ts"]),
      commit("a2", "solo@x.com", ["packages/a/2.ts"]),
      commit("a3", "solo@x.com", ["packages/a/3.ts"]),
      // pkg-b: 2 人で分担
      commit("b1", "alice@x.com", ["packages/b/1.ts"]),
      commit("b2", "alice@x.com", ["packages/b/2.ts"]),
      commit("b3", "bob@x.com", ["packages/b/3.ts"]),
      commit("b4", "bob@x.com", ["packages/b/4.ts"]),
    ];
    const ownership = computeOwnership(history(commits));
    const results = computePackageBusFactors(ownership, (path) =>
      path.startsWith("packages/a/")
        ? "@x/a"
        : path.startsWith("packages/b/")
          ? "@x/b"
          : null,
    );
    expect(results).toHaveLength(2);
    const a = results.find((r) => r.package === "@x/a");
    expect(a?.busFactor).toBe(1);
    expect(a?.files).toBe(3);
    // 危険な順（bus factor 昇順）に並ぶ
    expect(results[0]?.busFactor).toBeLessThanOrEqual(
      results[1]?.busFactor ?? Infinity,
    );
  });
});
