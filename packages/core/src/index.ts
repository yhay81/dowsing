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
} from "./ast/metrics.js";
export { scanWorkspaceFiles, packageOf, type ScannedFile } from "./ast/scan.js";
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
  SCHEMA_VERSION,
  yacsReportSchema,
  workspaceSchema,
  workspacePackageSchema,
  metaSchema,
  gitMetaSchema,
  fileEntrySchema,
  packageMetricsSchema,
  packageEdgeSchema,
  couplingSchema,
  packageCouplingSchema,
  fileCouplingSchema,
  findingSchema,
  type YacsReport,
  type YacsWorkspace,
  type YacsFileEntry,
  type YacsPackageCoupling,
  type YacsFinding,
} from "./model/schema.js";
export { buildReport, type BuildReportOptions } from "./report.js";
