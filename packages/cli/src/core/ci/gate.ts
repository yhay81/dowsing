import type { DowsingReport } from "../model/schema.js";

/**
 * The CI quality gate.
 *
 * Design rule: **nothing fails by default**. Only thresholds named explicitly are
 * checked. A gate that turns the repository red on day one gets disabled wholesale,
 * so the intended workflow is: measure where you are, start from a level you can
 * pass, and tighten it as things improve.
 */

export interface GateThresholds {
  /** Fail if any package has health below this. */
  minPackageHealth?: number;
  /** Fail if any file has health below this. */
  minFileHealth?: number;
  /** Fail if any file has a hotspot score above this. */
  maxHotspotScore?: number;
  /** Fail if any package has a bus factor below this (packages with few files are exempt). */
  minBusFactor?: number;
  /** Fail if the number of hidden couplings exceeds this. */
  maxHiddenCoupling?: number;
  /** Minimum file count for a package to be subject to the bus factor check (default 3). */
  busFactorMinFiles?: number;
}

export interface GateViolation {
  rule: string;
  target: string;
  actual: number;
  threshold: number;
  message: string;
}

export interface GateResult {
  passed: boolean;
  violations: GateViolation[];
  /** Number of rules checked. Zero means no threshold was specified at all. */
  checkedRules: number;
}

export function evaluateGate(
  report: DowsingReport,
  thresholds: GateThresholds,
): GateResult {
  const violations: GateViolation[] = [];
  let checkedRules = 0;

  if (thresholds.minPackageHealth !== undefined) {
    checkedRules += 1;
    const limit = thresholds.minPackageHealth;
    for (const pkg of report.packages) {
      if (pkg.health === null || pkg.health >= limit) continue;
      violations.push({
        rule: "min-package-health",
        target: pkg.package,
        actual: Number(pkg.health.toFixed(2)),
        threshold: limit,
        message: `Package Code Health is ${pkg.health.toFixed(1)}, below the floor of ${limit}`,
      });
    }
  }

  if (thresholds.minFileHealth !== undefined) {
    checkedRules += 1;
    const limit = thresholds.minFileHealth;
    for (const file of report.files) {
      if (file.health.score >= limit) continue;
      const worst = file.health.smells[0];
      violations.push({
        rule: "min-file-health",
        target: file.path,
        actual: Number(file.health.score.toFixed(2)),
        threshold: limit,
        message:
          `Code Health is ${file.health.score.toFixed(1)}, below the floor of ${limit}` +
          (worst === undefined
            ? ""
            : ` (largest contributor: ${worst.kind} −${worst.penalty.toFixed(2)})`),
      });
    }
  }

  if (thresholds.maxHotspotScore !== undefined) {
    checkedRules += 1;
    const limit = thresholds.maxHotspotScore;
    for (const file of report.files) {
      if (file.hotspot.score <= limit) continue;
      violations.push({
        rule: "max-hotspot-score",
        target: file.path,
        actual: Number(file.hotspot.score.toFixed(3)),
        threshold: limit,
        message: `Hotspot score is ${file.hotspot.score.toFixed(2)}, above the ceiling of ${limit} (${file.hotspot.components.changeFrequency} commits x ${file.loc} LoC)`,
      });
    }
  }

  if (thresholds.minBusFactor !== undefined) {
    checkedRules += 1;
    const limit = thresholds.minBusFactor;
    const minFiles = thresholds.busFactorMinFiles ?? 3;
    for (const pkg of report.packages) {
      const bus = pkg.busFactor;
      if (bus === null || bus.files < minFiles || bus.busFactor >= limit)
        continue;
      violations.push({
        rule: "min-bus-factor",
        target: pkg.package,
        actual: bus.busFactor,
        threshold: limit,
        message: `Bus factor is ${bus.busFactor}, below the floor of ${limit} (${bus.files} files)`,
      });
    }
  }

  if (thresholds.maxHiddenCoupling !== undefined) {
    checkedRules += 1;
    const limit = thresholds.maxHiddenCoupling;
    const hidden =
      report.coupling?.packages.filter((c) => c.kind === "hidden") ?? [];
    if (hidden.length > limit) {
      violations.push({
        rule: "max-hidden-coupling",
        target: "workspace",
        actual: hidden.length,
        threshold: limit,
        message: `${hidden.length} hidden couplings, above the ceiling of ${limit}`,
      });
    }
  }

  violations.sort(
    (a, b) => a.rule.localeCompare(b.rule) || a.target.localeCompare(b.target),
  );
  return { passed: violations.length === 0, violations, checkedRules };
}
