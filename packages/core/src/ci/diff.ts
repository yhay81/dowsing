import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { DowseReport } from "../model/schema.js";

const execFileAsync = promisify(execFile);

/**
 * PR 差分の評価（docs/08-cli.md）。
 *
 * 「この変更は危険な場所に触れているか」を、既存の解析結果に照らして答える。
 * リンタと違い**変更そのものの良し悪しは判定しない** — 触れた場所のリスクを提示し、
 * レビュアの注意を向けるだけに留める（相関を因果と偽らない、正直さの原則）。
 */

export interface ChangedFileRisk {
  path: string;
  hotspotScore: number;
  health: number;
  package: string | null;
  /** そのファイルの churn */
  commits: number;
  /** 変更行数 */
  changedLines: number;
}

export interface CoupledButUntouched {
  /** 変更されたパッケージ */
  changed: string;
  /** 一緒に変わることが多いのに今回触れられていないパッケージ */
  untouched: string;
  degree: number;
  sharedCommits: number;
  kind: string;
}

export interface DiffAssessment {
  base: string;
  head: string;
  changedFiles: number;
  /** 解析対象（.ts/.tsx）で、かつリスク情報があるファイル */
  risky: ChangedFileRisk[];
  touchedPackages: string[];
  /** 共変更の相手なのに触れられていないパッケージ（見落としの候補） */
  missingCoupled: CoupledButUntouched[];
  /** 変更に含まれる hotspot 上位ファイル数 */
  hotspotTouches: number;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

/** base..head で変更されたファイルと変更行数を取得する */
export async function changedFilesBetween(
  rootDir: string,
  base: string,
  head: string,
): Promise<Map<string, number>> {
  const out = await git(rootDir, ["diff", "--numstat", `${base}...${head}`]);
  const result = new Map<string, number>();
  for (const line of out.split("\n")) {
    if (line.trim() === "") continue;
    const [added, removed, path] = line.split("\t");
    if (path === undefined) continue;
    result.set(
      path,
      (Number(added) || 0) + (Number(removed) || 0),
    );
  }
  return result;
}

export interface AssessDiffOptions {
  rootDir: string;
  report: DowseReport;
  base: string;
  head?: string;
  /** hotspot スコアがこれ以上なら「hotspot に触れた」と数える（既定 0.6） */
  hotspotThreshold?: number;
}

export async function assessDiff(
  options: AssessDiffOptions,
): Promise<DiffAssessment> {
  const head = options.head ?? "HEAD";
  const hotspotThreshold = options.hotspotThreshold ?? 0.6;
  const changed = await changedFilesBetween(
    options.rootDir,
    options.base,
    head,
  );

  const byPath = new Map(options.report.files.map((f) => [f.path, f]));
  const risky: ChangedFileRisk[] = [];
  const touchedPackages = new Set<string>();

  for (const [path, changedLines] of changed) {
    const file = byPath.get(path);
    if (file === undefined) continue; // 解析対象外（.md, 設定ファイル等）
    if (file.package !== null) touchedPackages.add(file.package);
    risky.push({
      path,
      hotspotScore: file.hotspot.score,
      health: file.health.score,
      package: file.package,
      commits: file.hotspot.components.changeFrequency,
      changedLines,
    });
  }
  risky.sort((a, b) => b.hotspotScore - a.hotspotScore);

  // 共変更の相手が触れられていないケースを拾う。
  // 「一緒に変えるべき」と断定はしない — 確認を促すだけ。
  const missingCoupled: CoupledButUntouched[] = [];
  for (const pair of options.report.coupling?.packages ?? []) {
    const aTouched = touchedPackages.has(pair.a);
    const bTouched = touchedPackages.has(pair.b);
    if (aTouched === bTouched) continue; // 両方触れた / 両方触れていない
    missingCoupled.push({
      changed: aTouched ? pair.a : pair.b,
      untouched: aTouched ? pair.b : pair.a,
      degree: pair.degree,
      sharedCommits: pair.shared,
      kind: pair.kind,
    });
  }
  missingCoupled.sort((a, b) => b.degree - a.degree);

  return {
    base: options.base,
    head,
    changedFiles: changed.size,
    risky,
    touchedPackages: [...touchedPackages].sort(),
    missingCoupled,
    hotspotTouches: risky.filter((r) => r.hotspotScore >= hotspotThreshold).length,
  };
}

/** PR コメント用の Markdown を生成する */
export function renderDiffMarkdown(assessment: DiffAssessment): string {
  const lines: string[] = ["## dowse — 変更のリスク評価", ""];

  if (assessment.risky.length === 0) {
    lines.push(
      `\`${assessment.base}...${assessment.head}\` の変更 ${assessment.changedFiles} ファイルに、解析対象の TypeScript ファイルは含まれていません。`,
    );
    return lines.join("\n");
  }

  lines.push(
    `\`${assessment.base}...${assessment.head}\`: ${assessment.changedFiles} ファイル変更、` +
      `うち解析対象 ${assessment.risky.length} ファイル / ${assessment.touchedPackages.length} パッケージ`,
    "",
  );

  if (assessment.hotspotTouches > 0) {
    lines.push(
      `> **hotspot に ${assessment.hotspotTouches} 件触れています。** 変更頻度が高く複雑な箇所なので、レビューを厚めに。`,
      "",
    );
  }

  lines.push(
    "| file | hotspot | health | commits | 変更行 |",
    "|---|---:|---:|---:|---:|",
  );
  for (const r of assessment.risky.slice(0, 15)) {
    const flag = r.hotspotScore >= 0.6 ? " 🔥" : "";
    lines.push(
      `| \`${r.path}\`${flag} | ${r.hotspotScore.toFixed(2)} | ${r.health.toFixed(1)} | ${r.commits} | ${r.changedLines} |`,
    );
  }
  if (assessment.risky.length > 15) {
    lines.push(`| _他 ${assessment.risky.length - 15} ファイル_ | | | | |`);
  }

  const hidden = assessment.missingCoupled.filter((c) => c.kind === "hidden");
  if (hidden.length > 0) {
    lines.push(
      "",
      "### 🔗 一緒に変わることが多いのに、今回触れられていないパッケージ",
      "",
      "依存関係はありませんが、過去には高頻度で同時に変更されています。**確認してください**（変更が必要とは限りません）。",
      "",
      "| 変更した | 触れていない | 結合度 | 共変更 |",
      "|---|---|---:|---:|",
    );
    for (const c of hidden.slice(0, 5)) {
      lines.push(
        `| ${c.changed} | **${c.untouched}** | ${Math.round(c.degree * 100)}% | ${c.sharedCommits} 回 |`,
      );
    }
  }

  lines.push(
    "",
    "<sub>スコアの式・閾値は docs/04-metrics.md に公開されています。これは注意喚起であり、変更の可否を判定するものではありません。</sub>",
  );
  return lines.join("\n");
}
