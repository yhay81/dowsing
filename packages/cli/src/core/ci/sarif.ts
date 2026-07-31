import { METRICS_URL, READING_URL } from "../links.js";
import type { DowsingReport } from "../model/schema.js";

/**
 * SARIF 2.1.0 output, for GitHub Code Scanning.
 *
 * What counts as a "result" is chosen carefully. dowsing is not a linter: listing
 * every smell as a warning would produce thousands of them and betray the very
 * purpose of the tool, which is to prioritise. So only **findings (places where
 * several indicators overlap) and threshold violations** are emitted.
 */

interface SarifLocation {
  physicalLocation: {
    artifactLocation: { uri: string };
    region?: { startLine: number };
  };
}

interface SarifResult {
  ruleId: string;
  level: "error" | "warning" | "note";
  message: { text: string };
  locations: SarifLocation[];
  properties?: Record<string, unknown>;
}

interface SarifRule {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  help: { text: string };
  /** Rendered as a link by SARIF viewers such as GitHub Code Scanning — an entry point for readers who have never heard of dowsing. */
  helpUri: string;
  defaultConfiguration: { level: "error" | "warning" | "note" };
  properties: { tags: string[] };
}

const RULES: Record<string, Omit<SarifRule, "id">> = {
  "dowsing/hotspot": {
    name: "Hotspot",
    shortDescription: { text: "Complex code that changes often" },
    fullDescription: {
      text: "A file that is high on both change frequency and complexity — where paying down technical debt returns the most. score = rank(change frequency) x rank(complexity).",
    },
    help: {
      text: `Formulas and thresholds: ${METRICS_URL}. Use \`dowsing why\` for what it co-changes with, and \`dowsing health --file\` for the complexity breakdown.`,
    },
    helpUri: METRICS_URL,
    defaultConfiguration: { level: "warning" },
    properties: { tags: ["maintainability", "technical-debt"] },
  },
  "dowsing/hidden-coupling": {
    name: "Hidden coupling",
    shortDescription: {
      text: "Packages that change together with no dependency",
    },
    fullDescription: {
      text: "A pair of packages repeatedly changed in the same commit despite having no edge in the dependency graph. The coupling does not appear in the structure, so changing only one of them may break the other.",
    },
    help: {
      text: `Formulas and thresholds: ${METRICS_URL}. Use \`dowsing why <a> <b>\` to identify the files actually changing together.`,
    },
    helpUri: METRICS_URL,
    defaultConfiguration: { level: "warning" },
    properties: { tags: ["architecture", "coupling"] },
  },
  "dowsing/bus-factor": {
    name: "Bus factor",
    shortDescription: { text: "Knowledge concentrated in one developer" },
    fullDescription: {
      text: "This package effectively has one author or fewer; if they move on, maintaining it becomes difficult. Treat this as team risk, not as an evaluation of a person.",
    },
    help: {
      text: `Formula: ${METRICS_URL} (DOA by Avelino et al., plus a greedy selection). Read it as team risk, never as a judgement of a person: ${READING_URL}`,
    },
    helpUri: READING_URL,
    defaultConfiguration: { level: "note" },
    properties: { tags: ["knowledge", "risk"] },
  },
  "dowsing/code-health": {
    name: "Code health",
    shortDescription: { text: "Low Code Health" },
    fullDescription: {
      text: "The score is a weighted sum of the smells detected. Every formula, threshold, and weight is published, so the breakdown reproduces the score.",
    },
    help: {
      text: `Formulas and weights: ${METRICS_URL}. Run \`dowsing health --file <path>\` for the deduction breakdown.`,
    },
    helpUri: METRICS_URL,
    defaultConfiguration: { level: "warning" },
    properties: { tags: ["maintainability"] },
  },
};

export interface SarifOptions {
  /** Emit findings at or above this severity (default 0.5). */
  minSeverity?: number;
  /** Cap on the number of results (default 100), to keep the output free of noise. */
  limit?: number;
  toolVersion?: string;
}

/** Infer a file path from a finding target. Returns null when the target is a package name. */
function locationFor(
  report: DowsingReport,
  target: string,
): SarifLocation | null {
  const file = report.files.find((f) => f.path === target);
  if (file !== undefined) {
    return {
      physicalLocation: { artifactLocation: { uri: file.path } },
    };
  }
  // For a package, point at its representative file (the one with the lowest health)
  const pkg = report.workspace.packages.find((p) => p.name === target);
  if (pkg !== undefined) {
    const worst = report.files
      .filter((f) => f.package === target)
      .sort((a, b) => a.health.score - b.health.score)[0];
    const uri = worst?.path ?? `${pkg.relDir}/package.json`;
    return { physicalLocation: { artifactLocation: { uri } } };
  }
  return null;
}

const KIND_TO_RULE: Record<string, string> = {
  "hotspot-file": "dowsing/hotspot",
  "hotspot-package": "dowsing/hotspot",
  "hidden-coupling": "dowsing/hidden-coupling",
  "bus-factor": "dowsing/bus-factor",
  "unhealthy-package": "dowsing/code-health",
};

export function toSarif(
  report: DowsingReport,
  options: SarifOptions = {},
): unknown {
  const minSeverity = options.minSeverity ?? 0.5;
  const limit = options.limit ?? 100;

  const results: SarifResult[] = [];
  const usedRules = new Set<string>();

  for (const finding of report.findings) {
    if (finding.severity < minSeverity) continue;
    if (results.length >= limit) break;
    const ruleId = KIND_TO_RULE[finding.kind];
    if (ruleId === undefined) continue;

    const location = locationFor(report, finding.target);
    if (location === null) continue;
    usedRules.add(ruleId);

    results.push({
      ruleId,
      level:
        finding.severity >= 0.8
          ? "warning"
          : finding.severity >= 0.6
            ? "warning"
            : "note",
      message: { text: `${finding.target}: ${finding.summary}` },
      locations: [location],
      properties: {
        severity: Number(finding.severity.toFixed(3)),
        ...finding.evidence,
      },
    });
  }

  const rules: SarifRule[] = [...usedRules].map((id) => ({
    id,
    ...(RULES[id] ?? {
      name: id,
      shortDescription: { text: id },
      fullDescription: { text: id },
      help: { text: `Formulas and thresholds: ${METRICS_URL}` },
      helpUri: METRICS_URL,
      defaultConfiguration: { level: "note" as const },
      properties: { tags: [] },
    }),
  }));

  return {
    $schema:
      "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "dowsing",
            informationUri: "https://github.com/yhay81/dowsing",
            version: options.toolVersion ?? report.meta.toolVersion,
            rules,
          },
        },
        results,
        // Record the analysis conditions, so a reader can tell what was examined
        properties: {
          complexityProxy: report.config.complexity,
          gitSince: report.meta.git?.since ?? null,
          commitCount: report.meta.git?.commitCount ?? 0,
          exclusions: report.meta.git?.exclusions ?? null,
          shallowClone: report.meta.git?.shallow ?? false,
        },
      },
    ],
  };
}
