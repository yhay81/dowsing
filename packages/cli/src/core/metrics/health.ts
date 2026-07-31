import type { ScannedFile } from "../ast/scan.js";
import type { FunctionMetric } from "../ast/metrics.js";

/**
 * Code Health（透明版）— docs/04-metrics.md §E。
 *
 * CodeScene の Code Health は式・閾値・重みが非公開で、再現も検証も
 * カスタマイズもできない。dowsing はこれを**全公開・完全分解可能**にする
 * （docs/00-vision.md 賭け 3）。
 *
 *   health(f) = 10 − Σ_smell (weight × severity)   下限 1.0
 *   health(pkg) = LoC 重み付き平均
 *
 * severity は「閾値をどれだけ超えたか」を 0–1 に正規化した値で、
 * 各 smell がスコアから何点引いたかを必ず内訳として保持する。
 *
 * **正直さ**: 閾値と重みは仮説であり、リポジトリごとの校正対象。
 * LoC だけを見たベースラインとの差分も併記し、
 * 「health が LoC の言い換えではない」ことを検証可能にする。
 */

export type SmellKind =
  | "complex-method"
  | "high-cognitive-complexity"
  | "large-file"
  | "many-arguments";

export interface SmellThresholds {
  /** cyclomatic がこれを超える関数（McCabe / CodeScene / ESLint） */
  cyclomatic: number;
  /** cognitive がこれを超える関数（SonarSource） */
  cognitive: number;
  /** 実効 LoC がこれを超えるファイル */
  fileLoc: number;
  /** 引数がこれを超える関数 */
  arguments: number;
}

export interface SmellWeights {
  "complex-method": number;
  "high-cognitive-complexity": number;
  "large-file": number;
  "many-arguments": number;
}

/** 既定の閾値（docs/04-metrics.md の一覧より）。すべて設定可能 */
export const DEFAULT_THRESHOLDS: SmellThresholds = {
  cyclomatic: 10,
  cognitive: 15,
  fileLoc: 400,
  arguments: 4,
};

/**
 * 校正時に閾値が動ける範囲。
 *
 * 下限が要るのは、単純なリポジトリで p95 を取ると閾値が現実離れして低くなるため
 * （実測: nestjs/nest は cyclomatic の p95 が 4）。分岐 5 個の関数を
 * 「複雑」と呼び始めるとゲートがノイズになる。
 *
 * 上限が要るのは逆で、既に複雑なリポジトリで p95 を取ると閾値が青天井になり、
 * 「全員が悪いなら誰も悪くない」になるため（実測: vuejs/core は cognitive の p95 が 52）。
 * 既定値の 3 倍で止める。
 */
const CALIBRATION_BOUNDS: Record<keyof SmellThresholds, [number, number]> = {
  cyclomatic: [8, 30],
  cognitive: [12, 45],
  fileLoc: [250, 1200],
  arguments: [4, 8],
};

/** 昇順ソート済み配列から百分位を取る（線形補間はしない。閾値は整数で扱う） */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  return (
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0
  );
}

/**
 * リポジトリ自身の分布から閾値を導く（既定 p95）。
 *
 * **これは絶対評価を相対評価に変える**。校正すると常に上位 5% 前後が smell として
 * 出るので、「コードベース全体が均一に劣化している」状態は見えなくなる。
 * その代わり、既定値が合わないリポジトリ（実測では 8 件中 2 件）で
 * 発火率が 0.3% や 22% に振れる問題が解消する。
 *
 * 既定は絶対評価のまま。校正はオプトインにしてある。
 */
export function calibrateThresholds(
  files: readonly ScannedFile[],
  percentileRank = 0.95,
): SmellThresholds {
  // 母集団は「ファイルごとの最悪関数」にする。smell はファイル単位で発火する
  // （ファイル内に 1 つでも閾値超えの関数があれば付く）ので、全関数を並べて
  // 百分位を取ると母集団がずれる。大半の関数は自明なので p95 でも極端に低くなり、
  // 校正値が常に下限に張り付く。
  const fnValues = (key: "cyclomatic" | "cognitive" | "params"): number[] =>
    files
      .map((f) => Math.max(0, ...f.functions.map((fn) => fn[key])))
      .filter((v) => v > 0)
      .sort((a, b) => a - b);
  const raw: SmellThresholds = {
    cyclomatic: percentile(fnValues("cyclomatic"), percentileRank),
    cognitive: percentile(fnValues("cognitive"), percentileRank),
    fileLoc: percentile(
      files.map((f) => f.loc).sort((a, b) => a - b),
      percentileRank,
    ),
    arguments: percentile(fnValues("params"), percentileRank),
  };
  const out = { ...DEFAULT_THRESHOLDS };
  for (const key of Object.keys(out) as (keyof SmellThresholds)[]) {
    const v = raw[key];
    if (!Number.isFinite(v)) continue; // 関数が 1 つも無い等
    const [lo, hi] = CALIBRATION_BOUNDS[key];
    out[key] = Math.max(lo, Math.min(hi, Math.round(v)));
  }
  return out;
}

/**
 * 既定の重み。**これは仮説である**。
 * cognitive は「理解のしやすさ」の代理指標として最も裏付けがあるため重くし、
 * ファイル長は間接的な指標なので軽くしている。
 */
export const DEFAULT_WEIGHTS: SmellWeights = {
  "high-cognitive-complexity": 3.0,
  "complex-method": 2.5,
  "large-file": 1.5,
  "many-arguments": 1.0,
};

export interface SmellFinding {
  kind: SmellKind;
  /** 0–1。閾値をどれだけ超えたか */
  severity: number;
  /** このsmell が health から引いた点数 */
  penalty: number;
  /** 実測値 */
  value: number;
  threshold: number;
  /** 該当箇所（関数名など） */
  locations: string[];
  /** なぜ問題なのか（透明性） */
  explanation: string;
}

export interface FileHealth {
  path: string;
  /** 1.0–10.0 */
  score: number;
  smells: SmellFinding[];
  /** LoC だけを見た場合のスコア（正直さのためのベースライン） */
  locBaselineScore: number;
  /** score − locBaselineScore。0 に近いほど「LoC の言い換え」に近い */
  baselineDelta: number;
}

export interface HealthConfig {
  thresholds?: Partial<SmellThresholds>;
  weights?: Partial<SmellWeights>;
  /**
   * 閾値をリポジトリ自身の分布から導く（百分位, 0–1）。
   * `thresholds` で明示された項目のほうが優先される。
   */
  calibrate?: number;
}

/**
 * 閾値超過を 0–1 の severity に写す。
 * 閾値ちょうどで 0、閾値の 3 倍で 1 に飽和する（線形）。
 * 飽和させるのは、極端な外れ値が1つあるだけでスコアが振り切れるのを防ぐため。
 */
function severityOf(value: number, threshold: number): number {
  if (value <= threshold) return 0;
  const excess = (value - threshold) / (threshold * 2);
  return Math.min(1, excess);
}

function worstFunctions(
  functions: FunctionMetric[],
  key: "cyclomatic" | "cognitive",
  threshold: number,
  limit = 5,
): { names: string[]; max: number } {
  const over = functions
    .filter((f) => f[key] > threshold)
    .sort((a, b) => b[key] - a[key]);
  return {
    names: over
      .slice(0, limit)
      .map(
        (f) => `${f.name} (${key}=${String(f[key])}, L${String(f.startLine)})`,
      ),
    max: over[0]?.[key] ?? 0,
  };
}

export function computeFileHealth(
  file: ScannedFile,
  config: HealthConfig = {},
): FileHealth {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...config.thresholds };
  const weights = { ...DEFAULT_WEIGHTS, ...config.weights };
  const smells: SmellFinding[] = [];

  const addSmell = (
    kind: SmellKind,
    value: number,
    threshold: number,
    locations: string[],
    explanation: string,
  ): void => {
    const severity = severityOf(value, threshold);
    if (severity <= 0) return;
    smells.push({
      kind,
      severity,
      penalty: weights[kind] * severity,
      value,
      threshold,
      locations,
      explanation,
    });
  };

  const cyclomatic = worstFunctions(
    file.functions,
    "cyclomatic",
    thresholds.cyclomatic,
  );
  if (cyclomatic.max > 0) {
    addSmell(
      "complex-method",
      cyclomatic.max,
      thresholds.cyclomatic,
      cyclomatic.names,
      "A function with many branches has many paths to cover in tests, so changes are easy to get wrong (McCabe)",
    );
  }

  const cognitive = worstFunctions(
    file.functions,
    "cognitive",
    thresholds.cognitive,
  );
  if (cognitive.max > 0) {
    addSmell(
      "high-cognitive-complexity",
      cognitive.max,
      thresholds.cognitive,
      cognitive.names,
      "Nesting and tangled control flow directly raise the cost of reading and understanding the code (Campbell / SonarSource)",
    );
  }

  addSmell(
    "large-file",
    file.loc,
    thresholds.fileLoc,
    [],
    "When one file accumulates too many responsibilities, the blast radius of a change becomes hard to see",
  );

  const wideFunctions = file.functions
    .filter((f) => f.params > thresholds.arguments)
    .sort((a, b) => b.params - a.params);
  if (wideFunctions.length > 0) {
    addSmell(
      "many-arguments",
      wideFunctions[0]?.params ?? 0,
      thresholds.arguments,
      wideFunctions
        .slice(0, 5)
        .map(
          (f) =>
            `${f.name} (${String(f.params)} args, L${String(f.startLine)})`,
        ),
      "Many parameters tighten coupling at every call site and invite mixing them up",
    );
  }

  const penalty = smells.reduce((sum, s) => sum + s.penalty, 0);
  const score = Math.max(1, 10 - penalty);

  // 正直さ: LoC だけで決めたスコアと比べる。
  // 差が小さいなら、その health は実質 LoC の言い換えということ。
  const locSeverity = severityOf(file.loc, thresholds.fileLoc);
  const locBaselineScore = Math.max(1, 10 - 10 * locSeverity);

  return {
    path: file.path,
    score,
    smells: smells.sort((a, b) => b.penalty - a.penalty),
    locBaselineScore,
    baselineDelta: score - locBaselineScore,
  };
}

export interface PackageHealth {
  package: string;
  /** LoC 重み付き平均（CodeScene と同じ集約） */
  score: number;
  files: number;
  loc: number;
  /** smell 種別ごとの検出ファイル数 */
  smellCounts: Record<SmellKind, number>;
  /** 最も health が低いファイル */
  worstFiles: { path: string; score: number }[];
}

export function aggregateHealthByPackage(
  files: ScannedFile[],
  healths: Map<string, FileHealth>,
): PackageHealth[] {
  const byPackage = new Map<
    string,
    {
      weighted: number;
      loc: number;
      files: number;
      smellCounts: Record<SmellKind, number>;
      entries: { path: string; score: number }[];
    }
  >();

  for (const file of files) {
    if (file.package === null) continue;
    const health = healths.get(file.path);
    if (health === undefined) continue;
    let entry = byPackage.get(file.package);
    if (entry === undefined) {
      entry = {
        weighted: 0,
        loc: 0,
        files: 0,
        smellCounts: {
          "complex-method": 0,
          "high-cognitive-complexity": 0,
          "large-file": 0,
          "many-arguments": 0,
        },
        entries: [],
      };
      byPackage.set(file.package, entry);
    }
    // LoC 0 のファイルも 1 として数え、空ファイルで平均が歪まないようにする
    const weight = Math.max(1, file.loc);
    entry.weighted += health.score * weight;
    entry.loc += weight;
    entry.files += 1;
    entry.entries.push({ path: file.path, score: health.score });
    for (const smell of health.smells) entry.smellCounts[smell.kind] += 1;
  }

  const results: PackageHealth[] = [];
  for (const [pkg, e] of byPackage) {
    results.push({
      package: pkg,
      score: e.loc > 0 ? e.weighted / e.loc : 10,
      files: e.files,
      loc: e.loc,
      smellCounts: e.smellCounts,
      worstFiles: e.entries.sort((a, b) => a.score - b.score).slice(0, 5),
    });
  }
  results.sort((a, b) => a.score - b.score);
  return results;
}
