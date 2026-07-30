import { packageOf } from "./ast/scan.js";
import { discoverWorkspace } from "./discover/workspace.js";
import { collectGitHistory } from "./git/log.js";
import {
  explainCoupling,
  type CouplingExplanation,
  type ExplainOptions,
  type TargetMatcher,
} from "./metrics/explain.js";

export interface ExplainRequest extends ExplainOptions {
  since?: string;
  until?: string;
}

export type TargetKind = "package" | "file" | "prefix";

export interface ResolvedTarget {
  input: string;
  kind: TargetKind;
  match: TargetMatcher;
}

/**
 * ユーザー入力（パッケージ名 / ファイルパス / ディレクトリ）を判定関数に変換する。
 * パッケージ名が最優先、次に完全一致のパス、最後に前方一致（ディレクトリ）。
 */
export function resolveTarget(
  input: string,
  packageNames: Set<string>,
  knownPaths: Set<string>,
  packageOfPath: (path: string) => string | null,
): ResolvedTarget {
  if (packageNames.has(input)) {
    return {
      input,
      kind: "package",
      match: (path) => packageOfPath(path) === input,
    };
  }
  const normalized = input.replace(/^\.\//, "").replace(/\/$/, "");
  if (knownPaths.has(normalized)) {
    return { input, kind: "file", match: (path) => path === normalized };
  }
  const prefix = `${normalized}/`;
  return {
    input,
    kind: "prefix",
    match: (path) => path === normalized || path.startsWith(prefix),
  };
}

export interface ExplainResult extends CouplingExplanation {
  kindA: TargetKind;
  kindB: TargetKind;
}

/**
 * 2 つの対象（パッケージ / ファイル / ディレクトリ）が
 * 「なぜ一緒に変わるのか」を git 履歴から説明する。
 */
export async function explainPair(
  rootDir: string,
  a: string,
  b: string,
  options: ExplainRequest = {},
): Promise<ExplainResult> {
  const workspace = await discoverWorkspace(rootDir);
  const history = await collectGitHistory(workspace.root, {
    ...(options.since !== undefined ? { since: options.since } : {}),
    ...(options.until !== undefined ? { until: options.until } : {}),
  });

  const packageNames = new Set(workspace.packages.map((p) => p.name));
  const knownPaths = new Set(
    history.commits.flatMap((c) => c.files.map((f) => f.path)),
  );
  const packageOfPath = (path: string): string | null =>
    packageOf(workspace, path);

  const targetA = resolveTarget(a, packageNames, knownPaths, packageOfPath);
  const targetB = resolveTarget(b, packageNames, knownPaths, packageOfPath);

  const explanation = explainCoupling(
    history,
    a,
    b,
    targetA.match,
    targetB.match,
    options,
  );
  return { ...explanation, kindA: targetA.kind, kindB: targetB.kind };
}
