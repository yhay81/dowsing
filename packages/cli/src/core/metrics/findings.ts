import type { PackageHotspot } from "./hotspot.js";
import type { PackageCouplingEdge } from "./hidden-coupling.js";
import type { DowsingFileEntry } from "../model/schema.js";

/**
 * findings: 単独のメトリクスではなく、複数の指標が重なった箇所を「まず見るべき場所」として合成する
 * （docs/08-cli.md の Top findings）。
 * 各 finding は必ず根拠（evidence）を伴い、なぜ挙がったかを追える。
 */

export type FindingKind =
  | "hotspot-file"
  | "hidden-coupling"
  | "hotspot-package"
  | "unused-dependency"
  | "bus-factor"
  | "unhealthy-package";

export interface Finding {
  kind: FindingKind;
  /** 対象（ファイルパス / パッケージ名 / "A ↔ B"） */
  target: string;
  /** 優先度。降順で並ぶ */
  severity: number;
  summary: string;
  /** スコアの根拠。数値はすべて他フィールドから再現できる */
  evidence: Record<string, string | number>;
}

export interface BuildFindingsInput {
  files: DowsingFileEntry[];
  packages: PackageHotspot[];
  packageCoupling: PackageCouplingEdge[];
  /** 宣言のみで import されていないワークスペース依存 */
  unusedDependencies?: { from: string; to: string }[];
  /** パッケージ単位の bus factor（知識の集中） */
  busFactors?: {
    package: string;
    busFactor: number;
    files: number;
    keyDevelopers: { email: string; ownedFiles: number }[];
  }[];
  /** パッケージ単位の health */
  packageHealth?: { package: string; score: number; files: number }[];
  topFiles?: number;
}

export function buildFindings(input: BuildFindingsInput): Finding[] {
  const findings: Finding[] = [];
  const topFiles = input.topFiles ?? 5;

  // 1. hotspot ファイル（score 上位）
  for (const file of input.files
    .filter((f) => f.hotspot.score > 0)
    .slice(0, topFiles)) {
    findings.push({
      kind: "hotspot-file",
      target: file.path,
      severity: file.hotspot.score,
      summary: `頻繁に変更され複雑（${file.hotspot.components.changeFrequency} commits, ${file.loc} LoC）`,
      evidence: {
        score: Number(file.hotspot.score.toFixed(3)),
        commits: file.hotspot.components.changeFrequency,
        loc: file.loc,
        authors: file.churn?.authors ?? 0,
        package: file.package ?? "-",
      },
    });
  }

  // 2. 隠れた結合（依存グラフに辺がないのに共変更）
  for (const edge of input.packageCoupling.filter((e) => e.kind === "hidden")) {
    findings.push({
      kind: "hidden-coupling",
      target: `${edge.a} ↔ ${edge.b}`,
      // 隠れた結合は構造に現れないぶん見落とされやすいので degree より重く扱う
      severity: edge.degree * 1.2,
      summary: `依存関係がないのに ${edge.shared} 回同時に変更されている（結合度 ${Math.round(edge.degree * 100)}%）`,
      evidence: {
        degree: Number(edge.degree.toFixed(3)),
        sharedCommits: edge.shared,
        revisionsA: edge.revisionsA,
        revisionsB: edge.revisionsB,
      },
    });
  }

  // 3. hotspot パッケージ（上位 3）
  // severity は LoC 重み平均をそのまま使う。個別ファイルや隠れた結合の方が
  // 直接 actionable なので、パッケージは文脈として下位に置く。
  for (const pkg of input.packages.slice(0, 3)) {
    if (pkg.hotspotSum <= 0) continue;
    findings.push({
      kind: "hotspot-package",
      target: pkg.package,
      severity: pkg.hotspotLocWeighted,
      summary: `パッケージ全体のリスクが高い（${pkg.files} files, ${pkg.churnCommits} file-commits）`,
      evidence: {
        hotspotSum: Number(pkg.hotspotSum.toFixed(2)),
        hotspotLocWeighted: Number(pkg.hotspotLocWeighted.toFixed(3)),
        files: pkg.files,
        loc: pkg.loc,
      },
    });
  }

  // 4. bus factor 1 のパッケージ（知識が 1 人に集中）
  for (const bus of input.busFactors ?? []) {
    if (bus.busFactor > 1 || bus.files < 3) continue;
    const key = bus.keyDevelopers[0];
    findings.push({
      kind: "bus-factor",
      target: bus.package,
      // hotspot ファイルと同程度に重く扱う（人が抜けると即座に効く）
      severity: 0.9,
      summary:
        bus.busFactor === 0
          ? `著者と呼べる開発者がいません（${bus.files} files）`
          : `知識が 1 人に集中しています（${bus.files} files）`,
      evidence: {
        busFactor: bus.busFactor,
        files: bus.files,
        keyDeveloper: key?.email ?? "-",
        ownedFiles: key?.ownedFiles ?? 0,
      },
    });
  }

  // 5. health が低いパッケージ
  for (const pkg of (input.packageHealth ?? [])
    .filter((p) => p.score < 5 && p.files >= 3)
    .slice(0, 3)) {
    findings.push({
      kind: "unhealthy-package",
      target: pkg.package,
      // health 10 → severity 0、health 1 → severity 0.9
      severity: (10 - pkg.score) / 10,
      summary: `Code Health が低い（${pkg.score.toFixed(1)} / 10, ${pkg.files} files）`,
      evidence: {
        health: Number(pkg.score.toFixed(2)),
        files: pkg.files,
      },
    });
  }

  // 6. 使われていない宣言依存
  for (const dep of input.unusedDependencies ?? []) {
    findings.push({
      kind: "unused-dependency",
      target: `${dep.from} → ${dep.to}`,
      severity: 0.1,
      summary: "package.json に宣言されているが import されていない",
      evidence: { from: dep.from, to: dep.to },
    });
  }

  findings.sort((a, b) => b.severity - a.severity);
  return findings;
}
