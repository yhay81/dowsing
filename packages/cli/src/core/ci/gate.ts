import type { DowsingReport } from "../model/schema.js";

/**
 * 品質ゲート（docs/08-cli.md「終了コードと CI 連携」）。
 *
 * 設計方針: **既定では何も落とさない**。閾値を明示的に指定したものだけを検査する。
 * 導入直後に大量の違反で赤くなると、チームはゲートごと無効化してしまうため、
 * 「まず現状を測り、達成可能な閾値から少しずつ締める」運用を促す。
 */

export interface GateThresholds {
  /** これを下回る health のパッケージがあれば失敗 */
  minPackageHealth?: number;
  /** これを下回る health のファイルがあれば失敗 */
  minFileHealth?: number;
  /** これを超える hotspot スコアのファイルがあれば失敗 */
  maxHotspotScore?: number;
  /** これを下回る bus factor のパッケージがあれば失敗（ファイル数が少ないものは除く） */
  minBusFactor?: number;
  /** 隠れた結合がこの数を超えたら失敗 */
  maxHiddenCoupling?: number;
  /** bus factor 検査の対象にする最小ファイル数（既定 3） */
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
  /** 検査したルール数（0 なら閾値が 1 つも指定されていない） */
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
        message: `パッケージの Code Health が ${pkg.health.toFixed(1)} で下限 ${limit} を下回っています`,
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
          `Code Health が ${file.health.score.toFixed(1)} で下限 ${limit} を下回っています` +
          (worst === undefined
            ? ""
            : `（最大の要因: ${worst.kind} −${worst.penalty.toFixed(2)}）`),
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
        message: `hotspot スコアが ${file.hotspot.score.toFixed(2)} で上限 ${limit} を超えています（${file.hotspot.components.changeFrequency} commits × ${file.loc} LoC）`,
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
        message: `bus factor が ${bus.busFactor} で下限 ${limit} を下回っています（${bus.files} files）`,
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
        message: `隠れた結合が ${hidden.length} 件あり上限 ${limit} を超えています`,
      });
    }
  }

  violations.sort(
    (a, b) => a.rule.localeCompare(b.rule) || a.target.localeCompare(b.target),
  );
  return { passed: violations.length === 0, violations, checkedRules };
}
