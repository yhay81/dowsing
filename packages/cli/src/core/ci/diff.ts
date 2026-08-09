import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { analyzeSource } from "../ast/metrics.js";
import { showFileAtRevision } from "../git/show.js";
import { collectGitHistory, isExcludedPath } from "../git/log.js";
import { explainCoupling } from "../metrics/explain.js";
import { DOCS_URL, METRICS_URL } from "../links.js";
import type { DowsingReport } from "../model/schema.js";
import type { z } from "zod";
import type { fileCouplingSchema } from "../model/schema.js";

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

/**
 * ファイルレベルの「共変更ツインの触り忘れ」警告。
 *
 * import グラフに映らない結合 — コピーされた双子ファイル・暗黙のプロトコル — は
 * grep にも AST にも Nx affected にも見えない。履歴だけが知っている。
 * 断定はせず、**過去のコミットという反証可能な証拠**を必ず添える。
 *
 * 事前登録した有用性研究（docs/12 実走記録 2026-08-09）は**不合格**だった:
 * 8 リポジトリ中央値で precision 0.24〜0.31、対照比 1.26（要 2 倍かつ ≥0.40）。
 * 登録の定めにより**既定 off** — `--co-change` か設定の `diff.coChange` で
 * オプトインしたときだけ動き、効果の主張（「見落としを防ぐ」）は行わない。
 * 警告は「歴史はこう言っている」という問いであって、指示ではない。
 */
export interface CoChangeReceipt {
  hash: string;
  date: string;
  subject: string;
}

export interface MissedFileCoChange {
  /** この PR が変更したファイル */
  changed: string;
  /** 歴史的にほぼ常に一緒に変わるのに、今回触れられていないファイル */
  untouched: string;
  /** 窓内で両者が同じコミットで変わった回数 */
  shared: number;
  /** 窓内で changed が変更されたリビジョン数（confidence の分母） */
  revisionsChanged: number;
  /** shared / revisionsChanged = 「changed を変えたとき untouched も変わった」率 */
  confidence: number;
  /** パッケージをまたぐか（同一パッケージ内なら false） */
  crossPackage: boolean;
  /**
   * パッケージペアの依存分類（hidden = 依存辺なし）。パッケージレベルの
   * coupling にペアが載っている場合のみ。ファイル単位の import 解決は
   * alias を取りこぼしうるので、ここでは主張しない。
   */
  packagePairKind: string | null;
  /** 証拠コミット（新しい順、最大 3 件）。警告は必ず検証可能にする */
  receipts: CoChangeReceipt[];
}

export interface CoChangeWarningOptions {
  /**
   * 既定 0.75。当初の 0.6 は事前登録研究のノイズ予算（警告 ≤ 1/10PR）を
   * 8/8 リポジトリで超過した。0.75/8 は precision を見ずにノイズ指標だけの
   * スイープで選んだ、予算を満たす最小の引き上げ（docs/12 実走記録）。
   */
  minConfidence?: number;
  /** 既定 8（経緯は minConfidence と同じ） */
  minShared?: number;
  /** 既定 3。0 で無効化 */
  limit?: number;
  /**
   * head 時点に存在するパスの集合（呼び出し側が git ls-tree で供給する）。
   * 指定時は untouched がここに無いペアを候補から外す。履歴窓には削除済み
   * ファイルとのペアが残っており、それを「触るべきだったかも」と出すのは
   * 検証不能な警告になる（ドッグフーディングで実際に踏んだ: 削除済みの
   * packages/mcp/src/index.ts が提示された）。
   */
  presentPaths?: ReadonlySet<string>;
}

type FileCouplingPair = z.infer<typeof fileCouplingSchema>;

function pairKey(a: string, b: string): string {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

/**
 * report の file coupling から「片側だけ変更されたペア」を高確信のものに絞って返す。
 * 純関数（git を読まない）— 証拠コミットは呼び出し側が別途取得する。
 */
export function selectMissedFileCoChanges(
  pairs: readonly FileCouplingPair[],
  changedPaths: ReadonlySet<string>,
  ignorePairs: readonly (readonly [string, string])[] = [],
  options: CoChangeWarningOptions = {},
): Omit<MissedFileCoChange, "crossPackage" | "packagePairKind" | "receipts">[] {
  const minConfidence = options.minConfidence ?? 0.75;
  const minShared = options.minShared ?? 8;
  const limit = options.limit ?? 3;
  if (limit === 0) return [];

  const ignored = new Set(ignorePairs.map(([a, b]) => pairKey(a, b)));
  const candidates: Omit<
    MissedFileCoChange,
    "crossPackage" | "packagePairKind" | "receipts"
  >[] = [];
  for (const pair of pairs) {
    const aChanged = changedPaths.has(pair.a);
    const bChanged = changedPaths.has(pair.b);
    if (aChanged === bChanged) continue; // 両方触れた / 両方触れていない
    if (ignored.has(pairKey(pair.a, pair.b))) continue;
    const changed = aChanged ? pair.a : pair.b;
    const untouched = aChanged ? pair.b : pair.a;
    // 削除済みファイルを「触り忘れ」とは言わない（slice 前に外し、枠を無駄にしない）
    if (
      options.presentPaths !== undefined &&
      !options.presentPaths.has(untouched)
    )
      continue;
    const revisionsChanged = aChanged ? pair.revisionsA : pair.revisionsB;
    const confidence = aChanged ? pair.confidenceAtoB : pair.confidenceBtoA;
    if (confidence < minConfidence || pair.shared < minShared) continue;
    candidates.push({
      changed,
      untouched,
      shared: pair.shared,
      revisionsChanged,
      confidence,
    });
  }
  candidates.sort(
    (x, y) =>
      y.confidence - x.confidence ||
      y.shared - x.shared ||
      x.changed.localeCompare(y.changed),
  );
  return candidates.slice(0, limit);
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
  /** 共変更ツインの触り忘れ候補（ファイル粒度・証拠コミット付き・最大 3 件） */
  missedCoChanges: MissedFileCoChange[];
  /** 変更に含まれる hotspot 上位ファイル数 */
  hotspotTouches: number;
  /** base → head で複雑度が実際にどう動いたか */
  complexity: ComplexityDelta;
  /**
   * report が shallow clone 由来なら true。履歴由来の数値（commits・共変更・
   * 証拠コミット）はすべて不完全なので、消費側は必ず注記を出すこと。
   */
  shallowClone: boolean;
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

/**
 * base..head で変更されたファイルと変更行数を取得する。
 *
 * `-z` は必須: 既定の改行区切りでは非 ASCII パスが core.quotepath で
 * 8 進クォートされ、履歴側（report / coupling）の生パスと一致しなくなる。
 * `--no-renames` も必須: 既定の rename 検出は `src/{old.ts => new.ts}` という
 * 合成パスを 1 行で返すため、rename+編集されたファイルが「変更された」と
 * 認識されず、そのファイル自身が共変更ツインとして誤警告される
 * （レビューで実証された偽警告。新パスの add + 旧パスの delete に分ければ、
 * どちらも履歴側の rename 解決済みパスと突き合わせられる）。
 */
export async function changedFilesBetween(
  rootDir: string,
  base: string,
  head: string,
): Promise<Map<string, number>> {
  const out = await git(rootDir, [
    "diff",
    "--numstat",
    "-z",
    "--no-renames",
    `${base}...${head}`,
  ]);
  const result = new Map<string, number>();
  for (const record of out.split("\0")) {
    if (record === "") continue;
    const [added, removed, path] = record.split("\t");
    if (path === undefined || path === "") continue;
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
  /** ファイルレベル共変更警告の閾値 */
  coChange?: CoChangeWarningOptions;
  /** 意図的に別々に変えるペア（順不同）。設定ファイルの diff.ignoreCoChangePairs */
  ignoreCoChangePairs?: readonly (readonly [string, string])[];
  /**
   * 証拠コミット取得用の履歴窓。report と同じ指定を渡すこと
   * （カレンダーモードなら since/until、固有時間モードなら maxCommits）。
   */
  since?: string;
  until?: string;
  maxCommits?: number;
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

  const missedCoChanges = await resolveMissedCoChanges(options, changed, head);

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
    missedCoChanges,
    hotspotTouches: risky.filter((r) => r.hotspotScore >= hotspotThreshold)
      .length,
    complexity,
    shallowClone: options.report.meta.git?.shallow ?? false,
  };
}

/**
 * ファイルレベルの触り忘れ候補を選び、生き残った分にだけ証拠コミットを付ける。
 * git log の再走査は警告が実際に出るときだけ（通常の PR では走らない）。
 *
 * advisory 専用の経路なので、ここでの git 失敗が `dowsing diff` 全体を
 * 落としてはならない — 警告なしに退化させ、理由を stderr に残す。
 */
async function resolveMissedCoChanges(
  options: AssessDiffOptions,
  changed: ReadonlyMap<string, number>,
  head: string,
): Promise<MissedFileCoChange[]> {
  try {
    return await resolveMissedCoChangesOrThrow(options, changed, head);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(
      `  co-change warnings skipped (evidence collection failed): ${detail.split("\n")[0] ?? detail}`,
    );
    return [];
  }
}

async function resolveMissedCoChangesOrThrow(
  options: AssessDiffOptions,
  changed: ReadonlyMap<string, number>,
  head: string,
): Promise<MissedFileCoChange[]> {
  const pairs = options.report.coupling?.files ?? [];
  if (pairs.length === 0) return [];

  // head 時点に存在するファイルだけを警告対象にする（削除済みとのペアを除外）
  const lsTree = await git(options.rootDir, [
    "ls-tree",
    "-r",
    "--name-only",
    "-z",
    head,
  ]);
  const presentPaths = new Set(lsTree.split("\0").filter((p) => p !== ""));

  const selected = selectMissedFileCoChanges(
    pairs,
    new Set(changed.keys()),
    options.ignoreCoChangePairs ?? [],
    { ...options.coChange, presentPaths },
  );
  if (selected.length === 0) return [];

  const packageByPath = new Map(
    options.report.files.map((f) => [f.path, f.package]),
  );
  const packagePairKinds = new Map(
    (options.report.coupling?.packages ?? []).map((p) => [
      pairKey(p.a, p.b),
      p.kind,
    ]),
  );

  // 証拠コミットは警告 1 セットにつき履歴 1 回の走査で済ませる
  const history = await collectGitHistory(options.rootDir, {
    ...(options.since !== undefined ? { since: options.since } : {}),
    ...(options.until !== undefined ? { until: options.until } : {}),
    ...(options.maxCommits !== undefined
      ? { maxCommits: options.maxCommits }
      : {}),
  });

  const resolved: MissedFileCoChange[] = [];
  for (const candidate of selected) {
    const pkgChanged = packageByPath.get(candidate.changed) ?? null;
    const pkgUntouched = packageByPath.get(candidate.untouched) ?? null;
    const crossPackage =
      pkgChanged !== null &&
      pkgUntouched !== null &&
      pkgChanged !== pkgUntouched;
    const packagePairKind = crossPackage
      ? (packagePairKinds.get(pairKey(pkgChanged, pkgUntouched)) ?? null)
      : null;
    const explanation = explainCoupling(
      history,
      candidate.changed,
      candidate.untouched,
      (path) => path === candidate.changed,
      (path) => path === candidate.untouched,
      { topCommits: 3, topFiles: 1 },
    );
    // 証拠を失った主張は出さない。report がキャッシュ由来で、相対 --since の
    // 窓が再走査時にずれた場合など、いま歩いた履歴に共変更が見つからないことが
    // ある。「Last times: (なし)」という証拠なし警告は契約違反なので落とす。
    if (explanation.commits.length === 0) continue;
    resolved.push({
      ...candidate,
      crossPackage,
      packagePairKind,
      receipts: explanation.commits.map((c) => ({
        hash: c.hash,
        date: c.date,
        subject: c.subject,
      })),
    });
  }
  return resolved;
}

/** 増減は符号を明示する（-41 と 41 は正反対の意味なので） */
function signed(n: number): string {
  return n > 0 ? `+${String(n)}` : String(n);
}

/** PR コメント用の Markdown を生成する */
export function renderDiffMarkdown(assessment: DiffAssessment): string {
  const lines: string[] = ["## dowsing — risk assessment", ""];

  // 共変更警告は解析対象外のファイル（.md 等）のペアでも出るので、
  // risky が空でもここで打ち切らない（警告も無ければ従来どおり 1 行で終わる）
  if (
    assessment.risky.length === 0 &&
    assessment.missedCoChanges.length === 0
  ) {
    lines.push(
      `No analysable TypeScript files among the ${assessment.changedFiles} files changed in \`${assessment.base}...${assessment.head}\`.`,
    );
    return lines.join("\n");
  }

  lines.push(
    `\`${assessment.base}...${assessment.head}\`: ${assessment.changedFiles} files changed, ` +
      `${assessment.risky.length} analysed across ${assessment.touchedPackages.length} packages`,
    "",
  );

  if (assessment.shallowClone) {
    lines.push(
      "> ⚠️ **Shallow clone** — history-derived numbers (commits, co-change counts, receipts) are incomplete. Use `fetch-depth: 0`.",
      "",
    );
  }

  // 看板の警告を先頭に（沈黙が既定なので、出るときは最初に目に入るべき）
  if (assessment.missedCoChanges.length > 0) {
    lines.push(
      "### 🔗 Files that usually change together with these — untouched in this PR",
      "",
      "History, not judgement: each row is a falsifiable claim with the commits that back it. " +
        "If a pair is intentionally diverging, add it to `diff.ignoreCoChangePairs` in `dowsing.config.ts` and it will never be flagged again.",
      "",
    );
    for (const m of assessment.missedCoChanges) {
      const pct = Math.round(m.confidence * 100);
      const kind =
        m.packagePairKind === "hidden"
          ? " The two packages have **no dependency edge** — nothing but history connects them."
          : "";
      lines.push(
        `- This PR edits \`${m.changed}\` but not \`${m.untouched}\` — in **${String(m.shared)} of ${String(m.revisionsChanged)}** ` +
          `recent meaningful changes to \`${m.changed}\`, both changed in the same commit (${String(pct)}%).${kind}`,
      );
      if (m.receipts.length > 0) {
        lines.push(
          `  Last times: ${m.receipts.map((r) => `\`${r.hash}\` (${r.date.slice(0, 10)})`).join(", ")}. It may not need changing — worth a look.`,
        );
      }
    }
    lines.push("");
  }

  if (assessment.risky.length > 0) {
    if (assessment.hotspotTouches > 0) {
      lines.push(
        `> **It touches ${assessment.hotspotTouches} hotspots.** These change often and are complex — review them closely.`,
        "",
      );
    }

    lines.push(
      "| file | hotspot | health | commits | lines |",
      "|---|---:|---:|---:|---:|",
    );
    for (const r of assessment.risky.slice(0, 15)) {
      const flag = r.hotspotScore >= 0.6 ? " 🔥" : "";
      lines.push(
        `| \`${r.path}\`${flag} | ${r.hotspotScore.toFixed(2)} | ${r.health.toFixed(1)} | ${r.commits} | ${r.changedLines} |`,
      );
    }
    if (assessment.risky.length > 15) {
      lines.push(
        `| _and ${assessment.risky.length - 15} more files_ | | | | |`,
      );
    }

    const cx = assessment.complexity;
    if (cx.files.length > 0) {
      lines.push(
        "",
        "### 📉 Measured complexity (base → head)",
        "",
        "| metric | base | head | delta |",
        "|---|---:|---:|---:|",
        `| cognitive | ${cx.before.cognitive} | ${cx.after.cognitive} | ${signed(cx.diff.cognitive)} |`,
        `| cyclomatic | ${cx.before.cyclomatic} | ${cx.after.cyclomatic} | ${signed(cx.diff.cyclomatic)} |`,
        `| LoC | ${cx.before.loc} | ${cx.after.loc} | ${signed(cx.diff.loc)} |`,
        "",
        cx.diff.cognitive === 0
          ? "Complexity of the changed files is unchanged."
          : cx.improved
            ? `This change **lowered cognitive complexity by ${String(-cx.diff.cognitive)}**.`
            : `This change **raised cognitive complexity by ${String(cx.diff.cognitive)}**.`,
      );
    }
  }

  const hidden = assessment.missingCoupled.filter((c) => c.kind === "hidden");
  if (hidden.length > 0) {
    lines.push(
      "",
      "### 🔗 Packages that usually change alongside these, but were not touched",
      "",
      "There is no dependency between them, but historically they change together often. **Worth a check** — they may not need changing.",
      "",
      "| changed | not touched | degree | co-changes |",
      "|---|---|---:|---:|",
    );
    for (const c of hidden.slice(0, 5)) {
      lines.push(
        `| ${c.changed} | **${c.untouched}** | ${Math.round(c.degree * 100)}% | ${c.sharedCommits} |`,
      );
    }
  }

  lines.push(
    "",
    `<sub>Every score formula and threshold is [published](${METRICS_URL}). This is a heads-up, not a judgement on whether the change is acceptable.` +
      ` Generated by [dowsing](${DOCS_URL}) (\`npx -y dowsing diff\`).</sub>`,
  );
  return lines.join("\n");
}
