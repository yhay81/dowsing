import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateGate } from "../src/core/ci/gate.js";
import { toSarif } from "../src/core/ci/sarif.js";
import {
  measureComplexityDelta,
  renderDiffMarkdown,
} from "../src/core/ci/diff.js";
import type { DowsingReport } from "../src/core/model/schema.js";

function report(overrides: Partial<DowsingReport> = {}): DowsingReport {
  return {
    schemaVersion: 0,
    meta: {
      generatedAt: "2026-07-31T00:00:00.000Z",
      repoRoot: "/tmp/x",
      toolVersion: "0.0.0",
      git: {
        since: "12 months ago",
        until: null,
        commitCount: 100,
        shallow: false,
        exclusions: {
          merges: 1,
          bots: 0,
          formatOnly: 0,
          ignoreRevs: 0,
          largeChangesets: 0,
        },
      },
    },
    workspace: {
      manager: "pnpm",
      tools: { turborepo: true, nx: false, vitePlus: false },
      packages: [
        {
          name: "@x/a",
          relDir: "packages/a",
          version: "1.0.0",
          private: true,
          hasTsconfig: true,
        },
      ],
    },
    files: [
      {
        path: "packages/a/src/bad.ts",
        package: "@x/a",
        lines: 500,
        loc: 450,
        complexity: {
          cyclomatic: 40,
          cyclomaticMax: 25,
          cognitive: 60,
          cognitiveMax: 40,
        },
        churn: {
          commits: 30,
          authors: 2,
          addedLines: 500,
          deletedLines: 100,
          firstSeen: "2026-01-01T00:00:00+09:00",
          lastChanged: "2026-06-01T00:00:00+09:00",
        },
        hotspot: {
          score: 0.85,
          components: {
            changeFrequency: 30,
            complexity: 450,
            frequencyRank: 0.95,
            complexityRank: 0.9,
            frequencyMinmax: 0.9,
            complexityMinmax: 0.9,
          },
        },
        churnVerification: null,
        health: {
          score: 3.2,
          smells: [
            {
              kind: "high-cognitive-complexity",
              severity: 1,
              penalty: 3,
              value: 40,
              threshold: 15,
              locations: ["f (cognitive=40, L10)"],
              explanation: "理解コストを押し上げる",
            },
          ],
          locBaselineScore: 9.4,
          baselineDelta: -6.2,
        },
        ownership: {
          mainDeveloper: "a@x.com",
          mainDeveloperShare: 0.8,
          minorContributors: 1,
          contributors: 2,
        },
      },
    ],
    packages: [
      {
        package: "@x/a",
        files: 5,
        loc: 1000,
        churnCommits: 50,
        hotspotSum: 2.1,
        hotspotLocWeighted: 0.4,
        health: 4.2,
        busFactor: {
          busFactor: 1,
          files: 5,
          orphanedRatio: 0,
          keyDevelopers: [{ email: "a@x.com", ownedFiles: 5 }],
        },
      },
    ],
    packageGraph: { nodes: ["@x/a"], edges: [] },
    coupling: {
      filters: {
        minRevisions: 5,
        minShared: 5,
        minDegree: 0.3,
        maxChangesetSize: 50,
        limit: 500,
      },
      excludedLargeChangesets: 0,
      files: [],
      packages: [
        {
          a: "@x/a",
          b: "@x/b",
          shared: 10,
          revisionsA: 20,
          revisionsB: 20,
          degree: 0.5,
          confidenceAtoB: 0.5,
          confidenceBtoA: 0.5,
          kind: "hidden",
          dependencyDirection: null,
        },
      ],
    },
    findings: [
      {
        kind: "hotspot-file",
        target: "packages/a/src/bad.ts",
        severity: 0.85,
        summary: "頻繁に変更され複雑",
        evidence: { score: 0.85, commits: 30 },
      },
      {
        kind: "bus-factor",
        target: "@x/a",
        severity: 0.9,
        summary: "知識が 1 人に集中しています",
        evidence: { busFactor: 1, files: 5 },
      },
      {
        kind: "unused-dependency",
        target: "@x/a → @x/c",
        severity: 0.1,
        summary: "宣言されているが import されていない",
        evidence: { from: "@x/a", to: "@x/c" },
      },
    ],
    authors: [],
    config: { complexity: "loc" },
    ...overrides,
  } as DowsingReport;
}

describe("evaluateGate", () => {
  it("閾値を1つも指定しなければ何も検査しない（既定で落とさない）", () => {
    const result = evaluateGate(report(), {});
    expect(result.checkedRules).toBe(0);
    expect(result.passed).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("ファイル health の下限を検査する", () => {
    const result = evaluateGate(report(), { minFileHealth: 5 });
    expect(result.passed).toBe(false);
    expect(result.violations[0]?.rule).toBe("min-file-health");
    expect(result.violations[0]?.actual).toBeCloseTo(3.2);
    // 最大の減点要因が message に含まれる（行動につながる情報）
    expect(result.violations[0]?.message).toContain(
      "high-cognitive-complexity",
    );
  });

  it("閾値を満たしていれば通過する", () => {
    const result = evaluateGate(report(), { minFileHealth: 3 });
    expect(result.passed).toBe(true);
    expect(result.checkedRules).toBe(1);
  });

  it("bus factor はファイル数が少ないパッケージを対象外にする", () => {
    const small = report({
      packages: [
        {
          package: "@x/tiny",
          files: 1,
          loc: 10,
          churnCommits: 2,
          hotspotSum: 0,
          hotspotLocWeighted: 0,
          health: 10,
          busFactor: {
            busFactor: 1,
            files: 1,
            orphanedRatio: 0,
            keyDevelopers: [],
          },
        },
      ],
    });
    // 既定の busFactorMinFiles = 3 なので 1 ファイルのパッケージは無視
    expect(evaluateGate(small, { minBusFactor: 2 }).passed).toBe(true);
    // 閾値を下げれば検出される
    expect(
      evaluateGate(small, { minBusFactor: 2, busFactorMinFiles: 1 }).passed,
    ).toBe(false);
  });

  it("複数ルールを同時に検査できる", () => {
    const result = evaluateGate(report(), {
      minFileHealth: 5,
      minBusFactor: 2,
      maxHiddenCoupling: 0,
    });
    expect(result.checkedRules).toBe(3);
    expect(result.violations.map((v) => v.rule)).toEqual([
      "max-hidden-coupling",
      "min-bus-factor",
      "min-file-health",
    ]);
  });
});

describe("toSarif", () => {
  it("SARIF 2.1.0 の形を満たす", () => {
    const sarif = toSarif(report()) as {
      version: string;
      runs: {
        tool: { driver: { name: string; rules: { id: string }[] } };
        results: { ruleId: string; level: string; locations: unknown[] }[];
        properties: Record<string, unknown>;
      }[];
    };
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs[0]?.tool.driver.name).toBe("dowsing");
    // 使われたルールだけが定義される
    const ruleIds = sarif.runs[0]?.tool.driver.rules.map((r) => r.id) ?? [];
    expect(ruleIds).toContain("dowsing/hotspot");
    expect(ruleIds).toContain("dowsing/bus-factor");
  });

  it("低 severity の finding は出力しない（ノイズ抑制）", () => {
    const sarif = toSarif(report(), { minSeverity: 0.5 }) as {
      runs: { results: { message: { text: string } }[] }[];
    };
    const texts = sarif.runs[0]?.results.map((r) => r.message.text) ?? [];
    // severity 0.1 の unused-dependency は含まれない
    expect(texts.some((t) => t.includes("@x/c"))).toBe(false);
    expect(texts.some((t) => t.includes("bad.ts"))).toBe(true);
  });

  it("解析条件を properties に残す（何を見た結果か追える）", () => {
    const sarif = toSarif(report()) as {
      runs: { properties: { commitCount: number; shallowClone: boolean } }[];
    };
    expect(sarif.runs[0]?.properties.commitCount).toBe(100);
    expect(sarif.runs[0]?.properties.shallowClone).toBe(false);
  });
});

const EMPTY_SNAPSHOT = {
  loc: 0,
  cyclomatic: 0,
  cyclomaticMax: 0,
  cognitive: 0,
  cognitiveMax: 0,
  functions: 0,
};

const noComplexity = {
  files: [],
  before: EMPTY_SNAPSHOT,
  after: EMPTY_SNAPSHOT,
  diff: EMPTY_SNAPSHOT,
  improved: false,
};

describe("renderDiffMarkdown", () => {
  it("hotspot に触れた場合は警告を出す", () => {
    const md = renderDiffMarkdown({
      base: "main",
      head: "HEAD",
      changedFiles: 3,
      risky: [
        {
          path: "src/a.ts",
          hotspotScore: 0.9,
          health: 3,
          package: "@x/a",
          commits: 30,
          changedLines: 50,
        },
      ],
      touchedPackages: ["@x/a"],
      missingCoupled: [],
      hotspotTouches: 1,
      complexity: noComplexity,
    });
    expect(md).toContain("It touches 1 hotspots");
    expect(md).toContain("src/a.ts");
    // 判定ではなく注意喚起であることを明示している
    expect(md).toContain("not a judgement on whether the change is acceptable");
  });

  it("解析対象がなければその旨を返す", () => {
    const md = renderDiffMarkdown({
      base: "main",
      head: "HEAD",
      changedFiles: 2,
      risky: [],
      touchedPackages: [],
      missingCoupled: [],
      hotspotTouches: 0,
      complexity: noComplexity,
    });
    expect(md).toContain("No analysable TypeScript files");
  });

  it("触れていない共変更相手を確認候補として出す", () => {
    const md = renderDiffMarkdown({
      base: "main",
      head: "HEAD",
      changedFiles: 1,
      risky: [
        {
          path: "src/a.ts",
          hotspotScore: 0.3,
          health: 8,
          package: "@x/a",
          commits: 5,
          changedLines: 10,
        },
      ],
      touchedPackages: ["@x/a"],
      missingCoupled: [
        {
          changed: "@x/a",
          untouched: "@x/b",
          degree: 0.6,
          sharedCommits: 20,
          kind: "hidden",
        },
      ],
      hotspotTouches: 0,
      complexity: noComplexity,
    });
    expect(md).toContain("@x/b");
    // 断定しない表現になっている
    expect(md).toContain("they may not need changing");
  });
});

describe("measureComplexityDelta", () => {
  let repo: string;

  function git(args: string[]): void {
    execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  }

  beforeAll(async () => {
    repo = await mkdtemp(join(tmpdir(), "dowsing-cxdelta-"));
    git(["init", "-b", "main"]);
    git(["config", "user.name", "Alice"]);
    git(["config", "user.email", "alice@example.com"]);
    // 深いネストと分岐を持つ「前」の姿
    await writeFile(
      join(repo, "a.ts"),
      `export function f(xs: number[]): number {
  let total = 0;
  for (const x of xs) {
    if (x > 0) {
      if (x % 2 === 0) {
        total += x;
      } else {
        total -= x;
      }
    }
  }
  return total;
}
`,
    );
    await writeFile(join(repo, "notes.md"), "# not analyzable\n");
    git(["add", "-A"]);
    git(["commit", "-m", "before"]);

    // 単純化した「後」の姿
    await writeFile(
      join(repo, "a.ts"),
      `export function f(xs: number[]): number {
  return xs.reduce((total, x) => total + x, 0);
}
`,
    );
    git(["add", "-A"]);
    git(["commit", "-m", "after"]);
  });

  afterAll(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it("base と head の両方を測り直して差分を出す", async () => {
    const delta = await measureComplexityDelta(repo, "HEAD~1", "HEAD", [
      "a.ts",
      "notes.md",
    ]);
    // 解析対象外は落とす
    expect(delta.files.map((f) => f.path)).toEqual(["a.ts"]);
    expect(delta.before.cognitive).toBeGreaterThan(delta.after.cognitive);
    expect(delta.diff.cognitive).toBeLessThan(0);
    expect(delta.improved).toBe(true);
  });

  it("複雑度が増えた場合は improved=false（悪化も隠さない）", async () => {
    const delta = await measureComplexityDelta(repo, "HEAD", "HEAD~1", [
      "a.ts",
    ]);
    expect(delta.diff.cognitive).toBeGreaterThan(0);
    expect(delta.improved).toBe(false);
  });

  it("そのリビジョンに存在しないファイルは片側 null で扱う", async () => {
    const delta = await measureComplexityDelta(repo, "HEAD~1", "HEAD", [
      "missing.ts",
    ]);
    expect(delta.files).toHaveLength(0);
  });
});
