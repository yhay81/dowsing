import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { analyzeSource } from "../ast/metrics.js";
import { showFileAtRevision } from "../git/show.js";
import { isExcludedPath } from "../git/log.js";
import { DOCS_URL, METRICS_URL } from "../links.js";
import type { DowsingReport } from "../model/schema.js";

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
  /** base → head で複雑度が実際にどう動いたか */
  complexity: ComplexityDelta;
}

/**
 * 複雑度の実測（docs/00-vision.md 賭け 6）。
 *
 * hotspot ランキングは「ここを直せば効く」という**予測**にすぎない。
 * 直した結果として複雑度が本当に下がったかは、前後を測らないと分からない。
 * base と head の両方を git から読んで AST を測り直し、差分で示す。
 *
 * 変更が誰の手によるものか（人間・エージェント・自動整形）は問わない。
 * dowsing が起こした変更でなくても測れることが、この形の利点。
 */
export interface ComplexitySnapshot {
  loc: number;
  cyclomatic: number;
  cyclomaticMax: number;
  cognitive: number;
  cognitiveMax: number;
  functions: number;
}

export interface FileComplexityDelta {
  path: string;
  /** base 時点。そのリビジョンに存在しなければ null（新規追加） */
  before: ComplexitySnapshot | null;
  /** head 時点。存在しなければ null（削除） */
  after: ComplexitySnapshot | null;
  /** after − before（負の値 = 改善）。欠けている側は 0 として扱う */
  diff: ComplexitySnapshot;
}

export interface ComplexityDelta {
  files: FileComplexityDelta[];
  before: ComplexitySnapshot;
  after: ComplexitySnapshot;
  /** after − before の合計 */
  diff: ComplexitySnapshot;
  /** 主要指標（cognitive 合計）が下がったか。同点なら false */
  improved: boolean;
}

const ZERO: ComplexitySnapshot = {
  loc: 0,
  cyclomatic: 0,
  cyclomaticMax: 0,
  cognitive: 0,
  cognitiveMax: 0,
  functions: 0,
};

function snapshotOf(path: string, source: string): ComplexitySnapshot {
  const m = analyzeSource(path, source);
  return {
    loc: m.loc,
    cyclomatic: m.cyclomatic.total,
    cyclomaticMax: m.cyclomatic.max,
    cognitive: m.cognitive.total,
    cognitiveMax: m.cognitive.max,
    functions: m.functions.length,
  };
}

function subtract(
  after: ComplexitySnapshot,
  before: ComplexitySnapshot,
): ComplexitySnapshot {
  return {
    loc: after.loc - before.loc,
    cyclomatic: after.cyclomatic - before.cyclomatic,
    cyclomaticMax: after.cyclomaticMax - before.cyclomaticMax,
    cognitive: after.cognitive - before.cognitive,
    cognitiveMax: after.cognitiveMax - before.cognitiveMax,
    functions: after.functions - before.functions,
  };
}

function add(
  total: ComplexitySnapshot,
  one: ComplexitySnapshot,
): ComplexitySnapshot {
  return {
    loc: total.loc + one.loc,
    cyclomatic: total.cyclomatic + one.cyclomatic,
    // 合計に対する max は「最悪の関数」の意味なので足さずに最大を取る
    cyclomaticMax: Math.max(total.cyclomaticMax, one.cyclomaticMax),
    cognitive: total.cognitive + one.cognitive,
    cognitiveMax: Math.max(total.cognitiveMax, one.cognitiveMax),
    functions: total.functions + one.functions,
  };
}

const ANALYZABLE = /\.(ts|tsx|mts|cts)$/;

function isAnalyzable(path: string): boolean {
  return (
    ANALYZABLE.test(path) && !path.endsWith(".d.ts") && !isExcludedPath(path)
  );
}

/** base と head の両方でファイルを測り直し、差分を出す */
export async function measureComplexityDelta(
  rootDir: string,
  base: string,
  head: string,
  paths: readonly string[],
): Promise<ComplexityDelta> {
  const targets = paths.filter(isAnalyzable);
  const files = await Promise.all(
    targets.map(async (path): Promise<FileComplexityDelta | null> => {
      const [beforeSource, afterSource] = await Promise.all([
        showFileAtRevision(rootDir, base, path),
        showFileAtRevision(rootDir, head, path),
      ]);
      if (beforeSource === null && afterSource === null) return null;
      const before =
        beforeSource === null ? null : snapshotOf(path, beforeSource);
      const after = afterSource === null ? null : snapshotOf(path, afterSource);
      return {
        path,
        before,
        after,
        diff: subtract(after ?? ZERO, before ?? ZERO),
      };
    }),
  );

  const present = files.filter((f): f is FileComplexityDelta => f !== null);
  let beforeTotal = ZERO;
  let afterTotal = ZERO;
  for (const f of present) {
    beforeTotal = add(beforeTotal, f.before ?? ZERO);
    afterTotal = add(afterTotal, f.after ?? ZERO);
  }
  present.sort((a, b) => a.diff.cognitive - b.diff.cognitive);

  return {
    files: present,
    before: beforeTotal,
    after: afterTotal,
    diff: subtract(afterTotal, beforeTotal),
    improved: afterTotal.cognitive < beforeTotal.cognitive,
  };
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
    result.set(path, (Number(added) || 0) + (Number(removed) || 0));
  }
  return result;
}

export interface AssessDiffOptions {
  rootDir: string;
  report: DowsingReport;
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

  const complexity = await measureComplexityDelta(
    options.rootDir,
    options.base,
    head,
    [...changed.keys()],
  );

  return {
    base: options.base,
    head,
    changedFiles: changed.size,
    risky,
    touchedPackages: [...touchedPackages].sort(),
    missingCoupled,
    hotspotTouches: risky.filter((r) => r.hotspotScore >= hotspotThreshold)
      .length,
    complexity,
  };
}

/** 増減は符号を明示する（-41 と 41 は正反対の意味なので） */
function signed(n: number): string {
  return n > 0 ? `+${String(n)}` : String(n);
}

/** PR コメント用の Markdown を生成する */
export function renderDiffMarkdown(assessment: DiffAssessment): string {
  const lines: string[] = ["## dowsing — 変更のリスク評価", ""];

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

  const cx = assessment.complexity;
  if (cx.files.length > 0) {
    lines.push(
      "",
      "### 📉 複雑度の実測（base → head）",
      "",
      "| 指標 | base | head | 差分 |",
      "|---|---:|---:|---:|",
      `| cognitive | ${cx.before.cognitive} | ${cx.after.cognitive} | ${signed(cx.diff.cognitive)} |`,
      `| cyclomatic | ${cx.before.cyclomatic} | ${cx.after.cyclomatic} | ${signed(cx.diff.cyclomatic)} |`,
      `| LoC | ${cx.before.loc} | ${cx.after.loc} | ${signed(cx.diff.loc)} |`,
      "",
      cx.diff.cognitive === 0
        ? "変更されたファイルの複雑度は変わっていません。"
        : cx.improved
          ? `この変更で cognitive complexity が **${String(-cx.diff.cognitive)} 下がりました**。`
          : `この変更で cognitive complexity が **${String(cx.diff.cognitive)} 増えています**。`,
    );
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
    `<sub>スコアの式と閾値は[すべて公開](${METRICS_URL})されています。これは注意喚起であり、変更の可否を判定するものではありません。` +
      ` — [dowsing](${DOCS_URL}) が生成しました（\`npx -y dowsing diff\`）。</sub>`,
  );
  return lines.join("\n");
}
