import { discoverWorkspace } from "./discover/workspace.js";
import { collectGitHistory } from "./git/log.js";
import type { GitHistory } from "./git/types.js";
import { packageOf, scanWorkspaceFiles, type ScannedFile } from "./ast/scan.js";
import { buildPackageGraph } from "./graph/package-graph.js";
import { computeChurn, type FileChurn } from "./metrics/churn.js";
import { computeChangePattern } from "./metrics/change-pattern.js";
import { buildFileGraph } from "./graph/file-graph.js";
import {
  aggregateHotspotsByPackage,
  computeHotspots,
  type ComplexityProxy,
} from "./metrics/hotspot.js";
import {
  computeFileCoupling,
  computePackageCoupling,
  type CouplingFilters,
} from "./metrics/coupling.js";
import { classifyPackageCoupling } from "./metrics/hidden-coupling.js";
import { buildFindings } from "./metrics/findings.js";
import { verifyChurn, type ChurnVerification } from "./metrics/churn-verify.js";
import { computeOwnership, type OwnershipResult } from "./metrics/ownership.js";
import {
  computePackageBusFactors,
  type PackageBusFactor,
} from "./metrics/bus-factor.js";
import {
  aggregateHealthByPackage,
  calibrateThresholds,
  computeFileHealth,
  DEFAULT_THRESHOLDS,
  DEFAULT_WEIGHTS,
  type FileHealth,
  type HealthConfig,
} from "./metrics/health.js";
import {
  SCHEMA_VERSION,
  dowsingReportSchema,
  type DowsingReport,
} from "./model/schema.js";

export interface BuildReportOptions {
  /** 出力の meta.generatedAt（テスト用に注入可能） */
  now?: Date;
  toolVersion?: string;
  /** git が解釈できる日付表現。指定するとカレンダーモード（評価・過去時点用） */
  since?: string;
  until?: string;
  /** 固有時間モード（既定）の窓幅。既定 1000 変更単位 */
  maxCommits?: number;
  complexity?: ComplexityProxy;
  /** git 履歴収集をスキップ（テスト・非 git 環境用） */
  skipGit?: boolean;
  /** change coupling のフィルタ（既定は docs/04-metrics.md の値） */
  coupling?: CouplingFilters;
  /**
   * 偽 churn の検証（AST 比較でリネーム・整形のみの変更を除外）。
   * hotspot 上位 N 件だけを対象にする。0 / 未指定なら実行しない。
   */
  verifyChurnTop?: number;
  /** Code Health の閾値・重み（既定は docs/04-metrics.md の値。すべて仮説なので調整可） */
  health?: HealthConfig;
  /** 進捗ログ（CLI 用） */
  log?: (line: string) => void;
}

/**
 * 解析パイプラインの入口（docs/05-architecture.md）:
 * Discover → Collect(git, AST) → Compute(churn, hotspot) → Emit(dowsing.json)。
 * 出力は常に自スキーマで検証してから返す（透明性: 出力＝スキーマ）。
 */
export async function buildReport(
  rootDir: string,
  options: BuildReportOptions = {},
): Promise<DowsingReport> {
  const log = options.log ?? ((): void => {});
  const complexity = options.complexity ?? "loc";

  const workspace = await discoverWorkspace(rootDir);
  log(
    `Discovering workspace... ${workspace.packages.length} packages (${workspace.manager})`,
  );

  const scanPromise = scanWorkspaceFiles(workspace);

  let history: GitHistory | null = null;
  if (options.skipGit !== true) {
    try {
      history = await collectGitHistory(workspace.root, {
        ...(options.since !== undefined ? { since: options.since } : {}),
        ...(options.until !== undefined ? { until: options.until } : {}),
        ...(options.maxCommits !== undefined
          ? { maxCommits: options.maxCommits }
          : {}),
      });
      const e = history.exclusions;
      log(
        `Reading git history (${
          history.since !== null
            ? `since ${history.since}`
            : `last ${String(history.windowCommits)} change units`
        })... ${history.commits.length} commits`,
      );
      log(
        `  excluded: ${e.merges} merge, ${e.bots} bot, ${e.formatOnly} format-only, ${e.ignoreRevs} ignore-revs (${e.largeChangesets} large changesets flagged)`,
      );
      if (history.shallow) {
        log(
          "  ⚠ shallow clone detected — churn and hotspot accuracy are degraded (a full clone is recommended)",
        );
      }
    } catch {
      log(
        "  ⚠ cannot read git history (not a git repository?). Continuing without churn",
      );
      history = null;
    }
  }

  const files: ScannedFile[] = await scanPromise;
  log(`Parsing AST (oxc)... ${files.length} files`);

  const churn: Map<string, FileChurn> =
    history !== null ? computeChurn(history) : new Map();
  const changePattern =
    history === null
      ? null
      : computeChangePattern(history, (p) => packageOf(workspace, p));
  const hotspots = computeHotspots(files, churn, complexity);
  const packages = aggregateHotspotsByPackage(files, hotspots, churn);

  // Code Health（git 履歴に依存しないので常に計算する）
  //
  // 校正を頼まれたらここで先に閾値を決める。ファイル単位ではなくリポジトリ全体の
  // 分布が要るため、個々の computeFileHealth には解決済みの値を渡す。
  // 明示指定された閾値は校正値より優先する（部分的な上書きを許すため）。
  const calibrated =
    options.health?.calibrate === undefined
      ? undefined
      : calibrateThresholds(files, options.health.calibrate);
  const healthConfig: HealthConfig | undefined =
    calibrated === undefined
      ? options.health
      : {
          ...options.health,
          thresholds: { ...calibrated, ...options.health?.thresholds },
        };
  if (calibrated !== undefined) {
    log(
      `Calibrating health thresholds (p${String(Math.round((options.health?.calibrate ?? 0) * 100))})... ` +
        `cyclomatic>${String(healthConfig?.thresholds?.cyclomatic)} ` +
        `cognitive>${String(healthConfig?.thresholds?.cognitive)} ` +
        `loc>${String(healthConfig?.thresholds?.fileLoc)} ` +
        `args>${String(healthConfig?.thresholds?.arguments)}`,
    );
  }
  const healths = new Map<string, FileHealth>();
  for (const file of files) {
    healths.set(file.path, computeFileHealth(file, healthConfig));
  }
  const packageHealths = aggregateHealthByPackage(files, healths);
  const healthByPackage = new Map(packageHealths.map((p) => [p.package, p]));

  // Ownership / bus factor（git 履歴が必要）
  let ownership: OwnershipResult | null = null;
  let busFactors: PackageBusFactor[] = [];
  if (history !== null) {
    ownership = computeOwnership(history);
    busFactors = computePackageBusFactors(ownership, (path) =>
      packageOf(workspace, path),
    );
    const atRisk = busFactors.filter((b) => b.busFactor <= 1).length;
    log(
      `Computing ownership / bus factor... ${ownership.authors.size} authors` +
        (atRisk > 0 ? `, ⚠ ${atRisk} packages with bus factor ≤ 1` : ""),
    );
  }
  const busFactorByPackage = new Map(busFactors.map((b) => [b.package, b]));

  const graph = await buildPackageGraph(workspace, files);
  log(
    `Building package graph... ${graph.nodes.length} packages, ${graph.edges.length} edges`,
  );
  const fileGraph = buildFileGraph(workspace, files);
  log(
    `Building file graph... ${fileGraph.edges} edges, ${fileGraph.unresolvedImports} unresolved imports`,
  );

  // 解析対象外のファイル（テスト用フィクスチャ等）も coupling ではパッケージへ寄せたいので
  // ワークスペース定義から直接解決する
  const resolvePackage = (path: string): string | null =>
    packageOf(workspace, path);

  let coupling: DowsingReport["coupling"] = null;
  let classified: ReturnType<typeof classifyPackageCoupling> = {
    edges: [],
    hidden: [],
  };
  if (history !== null) {
    const fileCoupling = computeFileCoupling(history, options.coupling);
    const pkgCoupling = computePackageCoupling(
      history,
      resolvePackage,
      options.coupling,
    );
    classified = classifyPackageCoupling(pkgCoupling, graph);
    coupling = {
      filters: fileCoupling.filters,
      excludedLargeChangesets: fileCoupling.excludedLargeChangesets,
      files: fileCoupling.pairs,
      packages: classified.edges,
    };
    // 打ち切ったなら必ずそう言う。「500 件見つかった」と「500 件で打ち切った」は
    // 別の情報で、黙って切ると網羅したかのように読める（docs/00-vision.md 正直さの原則）
    const truncated = (n: number, total: number): string =>
      total > n ? `${String(n)}/${String(total)} (top only)` : String(n);
    log(
      `Computing change coupling... ` +
        `${truncated(fileCoupling.pairs.length, fileCoupling.totalPairs)} file pairs, ` +
        `${truncated(pkgCoupling.pairs.length, pkgCoupling.totalPairs)} package pairs ` +
        `(${String(classified.hidden.length)} hidden)`,
    );
  }
  log("Computing metrics... done");

  // 偽 churn の検証（オプトイン）。hotspot 上位のみを対象にコストを抑える。
  let verifications = new Map<string, ChurnVerification>();
  const verifyTop = options.verifyChurnTop ?? 0;
  if (verifyTop > 0 && history !== null) {
    const targets = hotspots
      .filter((h) => h.score > 0)
      .slice(0, verifyTop)
      .map((h) => h.path);
    verifications = await verifyChurn(
      workspace.root,
      targets,
      options.since !== undefined ? { since: options.since } : {},
    );
    let inflated = 0;
    let compared = 0;
    for (const v of verifications.values()) {
      inflated +=
        v.breakdown["rename-only"] +
        v.breakdown["format-only"] +
        v.breakdown["value-only"] +
        v.breakdown.identical;
      compared += v.rawCommits;
    }
    log(
      `Verifying churn (AST diff, top ${targets.length})... ${inflated} / ${compared} revisions were rename, format, or value-bump only`,
    );
  }

  const hotspotByPath = new Map(hotspots.map((h) => [h.path, h]));
  const fileEntries = files
    .map((f) => {
      const hotspot = hotspotByPath.get(f.path);
      const c = churn.get(f.path);
      return {
        path: f.path,
        package: f.package,
        lines: f.lines,
        loc: f.loc,
        complexity: {
          cyclomatic: f.cyclomatic.total,
          cyclomaticMax: f.cyclomatic.max,
          cognitive: f.cognitive.total,
          cognitiveMax: f.cognitive.max,
        },
        churn:
          c === undefined
            ? null
            : {
                commits: c.commits,
                authors: c.authors,
                addedLines: c.addedLines,
                deletedLines: c.deletedLines,
                firstSeen: c.firstSeen,
                lastChanged: c.lastChanged,
              },
        changePattern: ((): DowsingReport["files"][number]["changePattern"] => {
          const cp = changePattern?.files.get(f.path);
          if (cp === undefined) return null;
          return {
            activeDeciles: cp.activeDeciles,
            recencyIndex: cp.recencyIndex,
            coChangedFilesMedian: cp.coChangedFilesMedian,
            partnerPackages: cp.partnerPackages,
            crossPackageShare: cp.crossPackageShare,
            largeCommitShare: cp.largeCommitShare,
          };
        })(),
        graph: fileGraph.perFile.get(f.path) ?? {
          dependents: 0,
          typeOnlyDependents: 0,
          transitiveDependents: 0,
          dependencies: 0,
        },
        hotspot: {
          score: hotspot?.score ?? 0,
          components: hotspot?.components ?? {
            changeFrequency: 0,
            complexity: 0,
            frequencyRank: 0,
            complexityRank: 0,
            frequencyMinmax: 0,
            complexityMinmax: 0,
          },
        },
        churnVerification:
          ((): DowsingReport["files"][number]["churnVerification"] => {
            const v = verifications.get(f.path);
            if (v === undefined) return null;
            return {
              rawCommits: v.rawCommits,
              effectiveCommits: v.effectiveCommits,
              effectiveRatio: v.effectiveRatio,
              breakdown: v.breakdown,
            };
          })(),
        health: ((): DowsingReport["files"][number]["health"] => {
          const h = healths.get(f.path);
          if (h === undefined) {
            return {
              score: 10,
              smells: [],
              locBaselineScore: 10,
              baselineDelta: 0,
            };
          }
          return {
            score: h.score,
            smells: h.smells,
            locBaselineScore: h.locBaselineScore,
            baselineDelta: h.baselineDelta,
          };
        })(),
        ownership: ((): DowsingReport["files"][number]["ownership"] => {
          const o = ownership?.files.get(f.path);
          if (o === undefined) return null;
          return {
            mainDeveloper: o.mainDeveloper,
            mainDeveloperShare: o.mainDeveloperShare,
            minorContributors: o.minorContributors,
            contributors: o.contributions.length,
          };
        })(),
      };
    })
    .sort(
      (a, b) =>
        b.hotspot.score - a.hotspot.score || a.path.localeCompare(b.path),
    );

  const report: DowsingReport = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      generatedAt: (options.now ?? new Date()).toISOString(),
      repoRoot: workspace.root,
      toolVersion: options.toolVersion ?? "0.0.0",
      git:
        history === null
          ? null
          : {
              since: history.since,
              until: history.until,
              windowCommits: history.windowCommits,
              commitCount: history.commits.length,
              shallow: history.shallow,
              exclusions: history.exclusions,
            },
    },
    workspace: {
      manager: workspace.manager,
      tools: workspace.tools,
      packages: workspace.packages.map((p) => ({
        name: p.name,
        relDir: p.relDir,
        version: p.version,
        private: p.private,
        hasTsconfig: p.hasTsconfig,
      })),
    },
    files: fileEntries,
    packages: packages.map((p) => {
      const bus = busFactorByPackage.get(p.package);
      return {
        package: p.package,
        files: p.files,
        loc: p.loc,
        churnCommits: p.churnCommits,
        hotspotSum: p.hotspotSum,
        hotspotLocWeighted: p.hotspotLocWeighted,
        health: healthByPackage.get(p.package)?.score ?? null,
        busFactor:
          bus === undefined
            ? null
            : {
                busFactor: bus.busFactor,
                files: bus.files,
                orphanedRatio: bus.orphanedRatio,
                keyDevelopers: bus.keyDevelopers,
              },
      };
    }),
    packageGraph: { nodes: graph.nodes, edges: graph.edges },
    coupling,
    changeContext: changePattern?.context ?? null,
    fileGraph: {
      files: fileGraph.files,
      edges: fileGraph.edges,
      externalImports: fileGraph.externalImports,
      unresolvedImports: fileGraph.unresolvedImports,
    },
    findings: buildFindings({
      files: fileEntries,
      packages,
      packageCoupling: classified.edges,
      unusedDependencies: graph.edges
        .filter((e) => e.declared && !e.imported)
        .map((e) => ({ from: e.from, to: e.to })),
      busFactors,
      packageHealth: packageHealths,
    }),
    authors:
      ownership === null
        ? []
        : [...ownership.authors.values()].sort(
            (a, b) => b.addedLines - a.addedLines,
          ),
    config: {
      complexity,
      // 閾値と重みを出力に含める（透明性: スコアの再現に必要な情報をすべて残す）
      // 校正した場合は校正後の値を出す。スコアの再現に必要なのは
      // 「実際に使った閾値」であって既定値ではない
      healthThresholds: {
        ...DEFAULT_THRESHOLDS,
        ...healthConfig?.thresholds,
      },
      healthWeights: { ...DEFAULT_WEIGHTS, ...options.health?.weights },
    },
  };
  return dowsingReportSchema.parse(report);
}
