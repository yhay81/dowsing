export {
  discoverWorkspace,
  type WorkspaceInfo,
  type WorkspacePackage,
  type WorkspaceManager,
  type WorkspaceTools,
} from "./discover/workspace.js";
export {
  collectGitHistory,
  parseGitLogStream,
  isExcludedPath,
} from "./git/log.js";
export type {
  GitCommit,
  GitFileChange,
  GitHistory,
  GitExclusionStats,
  CollectGitHistoryOptions,
} from "./git/types.js";
export {
  analyzeSource,
  type FileAstMetrics,
  type FunctionMetric,
  type ImportBinding,
  type ImportedSymbol,
  type ExportedSymbol,
} from "./ast/metrics.js";
export { scanWorkspaceFiles, packageOf, type ScannedFile } from "./ast/scan.js";
export {
  buildFileGraph,
  createSpecifierResolver,
  type FileGraphEntry,
  type FileGraphResult,
  type ResolvedSpecifier,
} from "./graph/file-graph.js";
export {
  computeSymbolImpacts,
  type FileImpact,
  type SymbolReach,
  type SymbolGraphResult,
} from "./graph/symbol-graph.js";
export {
  fingerprintSource,
  compareStructure,
  type StructureFingerprint,
  type StructuralVerdict,
} from "./ast/structure.js";
export {
  verifyChurn,
  type ChurnVerification,
  type VerifyChurnOptions,
} from "./metrics/churn-verify.js";
export { showFileAtRevision, listRevisionsForFile } from "./git/show.js";
export { computeChurn, type FileChurn } from "./metrics/churn.js";
export {
  computeHotspots,
  aggregateHotspotsByPackage,
  type ComplexityProxy,
  type FileHotspot,
  type PackageHotspot,
  type HotspotComponents,
} from "./metrics/hotspot.js";
export {
  buildPackageGraph,
  resolveWorkspacePackage,
  type PackageGraph,
  type PackageEdge,
} from "./graph/package-graph.js";
export {
  computeFileCoupling,
  computePackageCoupling,
  type CouplingFilters,
  type CouplingPair,
  type CouplingResult,
} from "./metrics/coupling.js";
export {
  classifyPackageCoupling,
  type CouplingKind,
  type PackageCouplingEdge,
  type HiddenCouplingResult,
} from "./metrics/hidden-coupling.js";
export {
  buildFindings,
  type Finding,
  type FindingKind,
  type BuildFindingsInput,
} from "./metrics/findings.js";
export {
  computeOwnership,
  MINOR_CONTRIBUTOR_THRESHOLD,
  type OwnershipResult,
  type FileOwnership,
  type AuthorContribution,
  type AuthorSummary,
} from "./metrics/ownership.js";
export {
  computeBusFactor,
  computePackageBusFactors,
  degreeOfAuthorship,
  authorsOfFile,
  DOA_BASE,
  AUTHORSHIP_THRESHOLD,
  COVERAGE_THRESHOLD,
  type BusFactorResult,
  type PackageBusFactor,
} from "./metrics/bus-factor.js";
export {
  computeFileHealth,
  aggregateHealthByPackage,
  DEFAULT_THRESHOLDS,
  DEFAULT_WEIGHTS,
  type FileHealth,
  type PackageHealth,
  type SmellFinding,
  type SmellKind,
  type SmellThresholds,
  type SmellWeights,
  type HealthConfig,
} from "./metrics/health.js";
export {
  explainCoupling,
  type CouplingExplanation,
  type ExplainOptions,
  type FilePairShare,
  type FileInvolvement,
  type ExplainCommit,
  type TargetMatcher,
} from "./metrics/explain.js";
export {
  explainPair,
  resolveTarget,
  type ExplainRequest,
  type ExplainResult,
  type ResolvedTarget,
  type TargetKind,
} from "./explain-target.js";
export {
  SCHEMA_VERSION,
  dowsingReportSchema,
  workspaceSchema,
  workspacePackageSchema,
  metaSchema,
  gitMetaSchema,
  fileEntrySchema,
  churnVerificationSchema,
  packageMetricsSchema,
  packageEdgeSchema,
  couplingSchema,
  packageCouplingSchema,
  fileCouplingSchema,
  findingSchema,
  type DowsingReport,
  type DowsingWorkspace,
  type DowsingFileEntry,
  type DowsingPackageCoupling,
  type DowsingFinding,
  type DowsingFileHealth,
  type DowsingSmell,
  type DowsingAuthor,
} from "./model/schema.js";
export { buildReport, type BuildReportOptions } from "./report.js";
export { ensureOutputDir, OUTPUT_DIR } from "./output.js";
export {
  DOCS_URL,
  METRICS_URL,
  READING_URL,
  DATA_QUALITY_URL,
} from "./links.js";
export {
  defineConfig,
  loadConfig,
  dowsingConfigSchema,
  type DowsingConfig,
  type LoadedConfig,
} from "./config.js";
export {
  buildReportCached,
  computeCacheKey,
  type ReportCacheOptions,
  type CacheHit,
} from "./cache.js";
export {
  evaluateGate,
  type GateThresholds,
  type GateViolation,
  type GateResult,
} from "./ci/gate.js";
export {
  assessDiff,
  changedFilesBetween,
  renderDiffMarkdown,
  selectMissedFileCoChanges,
  type DiffAssessment,
  type ChangedFileRisk,
  type CoupledButUntouched,
  type MissedFileCoChange,
  type CoChangeReceipt,
  type CoChangeWarningOptions,
  type AssessDiffOptions,
} from "./ci/diff.js";
export { toSarif, type SarifOptions } from "./ci/sarif.js";
export {
  runBacktest,
  type BacktestOptions,
  type BacktestResult,
} from "./ci/backtest.js";
