import { describe, expect, it } from "vite-plus/test";
import type { DowsingReport } from "../src/core/index.js";
import { renderHtmlReport } from "../src/report-html.js";

const baseReport: DowsingReport = {
  schemaVersion: 0,
  meta: {
    generatedAt: "2026-07-31T00:00:00.000Z",
    repoRoot: "/tmp/demo",
    toolVersion: "0.0.0-test",
    git: {
      since: "12 months ago",
      until: null,
      windowCommits: null,
      commitCount: 100,
      shallow: false,
      exclusions: {
        merges: 3,
        bots: 2,
        formatOnly: 1,
        ignoreRevs: 0,
        largeChangesets: 4,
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
      path: "packages/a/src/<script>.ts",
      package: "@x/a",
      lines: 100,
      loc: 80,
      complexity: {
        cyclomatic: 10,
        cyclomaticMax: 5,
        cognitive: 8,
        cognitiveMax: 4,
      },
      churn: {
        commits: 12,
        authors: 3,
        addedLines: 100,
        deletedLines: 20,
        firstSeen: "2026-01-01T00:00:00+09:00",
        lastChanged: "2026-06-01T00:00:00+09:00",
      },
      hotspot: {
        score: 0.9,
        components: {
          changeFrequency: 12,
          complexity: 80,
          frequencyRank: 0.95,
          complexityRank: 0.95,
          frequencyMinmax: 0.9,
          complexityMinmax: 0.9,
        },
      },
      changePattern: {
        activeDeciles: 5,
        recencyIndex: 3,
        coChangedFilesMedian: 2,
        partnerPackages: 1,
        crossPackageShare: 0.4,
        largeCommitShare: 0.1,
      },
      graph: {
        dependents: 4,
        typeOnlyDependents: 1,
        transitiveDependents: 9,
        dependencies: 3,
      },
      churnVerification: null,
      health: {
        score: 6.5,
        smells: [
          {
            kind: "high-cognitive-complexity",
            severity: 0.5,
            penalty: 1.5,
            value: 30,
            threshold: 15,
            locations: ["handler (cognitive=30, L12)"],
            explanation: "ネストや制御フローの入り組みが理解コストを押し上げる",
          },
        ],
        locBaselineScore: 10,
        baselineDelta: -3.5,
      },
      ownership: {
        mainDeveloper: "alice@example.com",
        mainDeveloperShare: 0.7,
        minorContributors: 1,
        contributors: 3,
      },
    },
  ],
  packages: [
    {
      package: "@x/a",
      files: 1,
      loc: 80,
      churnCommits: 12,
      hotspotSum: 0.9,
      hotspotLocWeighted: 0.9,
      health: 6.5,
      busFactor: {
        busFactor: 1,
        files: 1,
        orphanedRatio: 0,
        keyDevelopers: [{ email: "alice@example.com", ownedFiles: 1 }],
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
    excludedLargeChangesets: 4,
    files: [],
    packages: [
      {
        a: "@x/a",
        b: "@x/b",
        shared: 9,
        revisionsA: 12,
        revisionsB: 10,
        degree: 0.82,
        confidenceAtoB: 0.75,
        confidenceBtoA: 0.9,
        kind: "hidden",
        dependencyDirection: null,
      },
    ],
  },
  findings: [
    {
      kind: "hidden-coupling",
      target: "@x/a ↔ @x/b",
      severity: 0.98,
      summary: "依存関係がないのに 9 回同時に変更されている",
      evidence: { degree: 0.82, sharedCommits: 9 },
    },
  ],
  authors: [
    {
      email: "alice@example.com",
      name: "Alice",
      commits: 12,
      addedLines: 100,
      ownedFiles: 1,
    },
  ],
  changeContext: {
    decileCount: 10,
    repoCoChangedFilesMedian: 1,
    commits: 120,
    largeChangesets: 4,
  },
  fileGraph: { files: 1, edges: 0, externalImports: 2, unresolvedImports: 0 },
  config: { complexity: "loc" },
};

describe("renderHtmlReport", () => {
  const html = renderHtmlReport(baseReport);

  it("外部から何も読み込まない自己完結 HTML を生成する", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    // 読み込み（src / stylesheet / @import / 画像）に外部 URL が現れないこと。
    // ネットワークが無くても、10 年後でも同じものが表示できる必要がある
    expect(html).not.toMatch(/(?:src|@import)\s*=?\s*["'(]?https?:\/\//);
    expect(html).not.toMatch(/<link[^>]+href="https?:\/\//);
    // データ埋め込み用の script が 1 つだけ
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it("dowsing への導線を持つ（このレポートを見た人が辿れる）", () => {
    // 表示に外部リソースは要らないが、リンクは張る。レポートは共有されて
    // dowsing を知らない人の目に触れる場所なので、そこが入口になる
    expect(html).toContain('<a href="https://dowsing.yhay81.com"');
    expect(html).toContain("dowsing.yhay81.com/metrics/");
  });

  it("埋め込みデータがそのままパースできる（</script> を壊さない）", () => {
    const match =
      /<script type="application\/json" id="dowsing-data">([\s\S]*?)<\/script>/.exec(
        html,
      );
    expect(match).not.toBeNull();
    const parsed = JSON.parse(match?.[1] ?? "") as DowsingReport;
    expect(parsed.files).toHaveLength(1);
    expect(parsed.findings[0]?.kind).toBe("hidden-coupling");
  });

  it("ファイルパスの HTML 特殊文字をエスケープする", () => {
    // パスに含まれる <script> がタグとして解釈されない
    expect(html).toContain("&lt;script&gt;.ts");
    expect(html).not.toContain("<script>.ts");
  });

  it("除外件数と隠れた結合を表示する（正直さ原則）", () => {
    expect(html).toContain("3 merge");
    expect(html).toContain("2 bot");
    expect(html).toContain("1 format-only");
    expect(html).toContain("hidden");
    expect(html).toContain("minShared=5");
  });

  it("共有される HTML にメールアドレスを埋め込まない", () => {
    // このファイルは「そのまま共有できる」ものとして提供している。表側は
    // ローカル部だけを出していたが、埋め込み JSON には全ファイル分の
    // mainDeveloper が生アドレスで入っており、テキストエディタで開けば
    // 貢献者名簿がそのまま読めていた。
    expect(html).not.toContain("alice@example.com");
    expect(html).toContain("alice");
  });

  it("findings の evidence も形で判定してマスクする", () => {
    // evidence は型のない bag なので、キー名ではなく値の形で判定する。
    // そうしないと finding を足すたびに漏れが復活する。
    const withKeyDeveloper = renderHtmlReport({
      ...baseReport,
      findings: [
        {
          kind: "bus-factor",
          target: "@x/a",
          severity: 0.9,
          summary: "Knowledge is concentrated in one person",
          evidence: { keyDeveloper: "bob@example.com", ownedFiles: 3 },
        },
      ],
    });
    expect(withKeyDeveloper).not.toContain("bob@example.com");
    expect(withKeyDeveloper).toContain('"keyDeveloper":"bob"');
  });

  it("git 履歴がない場合も破綻せず縮退表示する", () => {
    const degraded = renderHtmlReport({
      ...baseReport,
      meta: { ...baseReport.meta, git: null },
      coupling: null,
    });
    expect(degraded).toContain("No git history");
    expect(degraded).toContain("Nothing matched");
  });
});
