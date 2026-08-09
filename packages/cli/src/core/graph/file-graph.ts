import type { ScannedFile } from "../ast/scan.js";
import type { WorkspaceInfo } from "../discover/workspace.js";
import { resolveWorkspacePackage } from "./package-graph.js";

/**
 * File-level import graph and blast radius (docs/04-metrics.md §B-3, family 3).
 *
 * The structural axis of the decomposed metrics: how many files would a
 * contract change here reach? Computed from the oxc module records the scan
 * already produced — no type checker, no git. Resolution is static and
 * deliberately conservative:
 * - relative specifiers resolve against the scanned file set (extension and
 *   /index probing, NodeNext `.js` -> `.ts` mapping);
 * - workspace package specifiers resolve to conventional entry points
 *   (src/index, index) and subpaths;
 * - external packages are skipped (expected, counted);
 * - anything that should have resolved but did not is counted in
 *   `unresolvedImports` — tsconfig path aliases and dynamic imports are the
 *   known gaps, published rather than guessed at.
 *
 * Symbol-level reach (per-export referencing-file counts) lives in
 * symbol-graph.ts and shares this file's specifier resolver, so the two
 * granularities can never disagree about what resolves where.
 */

export interface FileGraphEntry {
  /** Files that import this file directly — its immediate blast radius */
  dependents: number;
  /** Of those, files whose every import of this file is type-only */
  typeOnlyDependents: number;
  /** Files that can reach this file through imports — the ripple upper bound */
  transitiveDependents: number;
  /** Resolved imports going out of this file */
  dependencies: number;
}

export interface FileGraphResult {
  perFile: Map<string, FileGraphEntry>;
  /** Diagnostics — published so the resolution's reach is visible */
  files: number;
  edges: number;
  externalImports: number;
  unresolvedImports: number;
}

const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts"];

function posixDirname(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

/** Normalize `a/b/../c` and `./` segments without touching the filesystem. */
function normalizeSegments(path: string): string {
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return ""; // escaped the repository root
      out.pop();
    } else out.push(seg);
  }
  return out.join("/");
}

/** Candidate repo-relative paths for a base path (extension / index probing). */
function candidatesFor(base: string): string[] {
  const candidates: string[] = [];
  // NodeNext-style explicit `.js` (and friends) point at the compiled name.
  const jsLike = /\.(js|jsx|mjs|cjs)$/.exec(base);
  if (jsLike !== null) {
    const stem = base.slice(0, -jsLike[0].length);
    for (const ext of EXTENSIONS) candidates.push(`${stem}${ext}`);
  }
  if (/\.(ts|tsx|mts|cts)$/.test(base)) candidates.push(base);
  for (const ext of EXTENSIONS) candidates.push(`${base}${ext}`);
  for (const ext of EXTENSIONS) candidates.push(`${base}/index${ext}`);
  return candidates;
}

/** 指定子の解決結果。external は想定内の非解決、unresolved は解決漏れ（診断対象） */
export type ResolvedSpecifier =
  | { kind: "file"; path: string }
  | { kind: "external" }
  | { kind: "unresolved" };

/**
 * import 指定子 → リポジトリ相対パスの静的 resolver。
 * file-graph と symbol-graph（爆風半径）で同一の解決規則を共有する —
 * 二つの解決規則が食い違うと「ファイルは依存しているのにシンボルは見えない」
 * という矛盾した診断を出してしまうため。
 */
export function createSpecifierResolver(
  workspace: WorkspaceInfo,
  byPath: ReadonlySet<string>,
): (fromPath: string, specifier: string) => ResolvedSpecifier {
  const packageNames = new Set(workspace.packages.map((p) => p.name));
  const relDirOf = new Map(
    workspace.packages.map((p) => [p.name, p.relDir === "." ? "" : p.relDir]),
  );
  return (fromPath, specifier) => {
    if (specifier.startsWith(".")) {
      const base = normalizeSegments(`${posixDirname(fromPath)}/${specifier}`);
      if (base === "") return { kind: "unresolved" };
      for (const c of candidatesFor(base))
        if (byPath.has(c)) return { kind: "file", path: c };
      return { kind: "unresolved" };
    }
    const pkg = resolveWorkspacePackage(specifier, packageNames);
    if (pkg === null) return { kind: "external" };
    const relDir = relDirOf.get(pkg) ?? "";
    const prefix = relDir === "" ? "" : `${relDir}/`;
    const subpath = specifier
      .slice(pkg.length)
      .replace(/^\//, "")
      .replace(/^src\//, "");
    const bases =
      subpath === ""
        ? [`${prefix}src/index`, `${prefix}index`, `${prefix}src/main`]
        : [`${prefix}${subpath}`, `${prefix}src/${subpath}`];
    for (const base of bases) {
      for (const c of candidatesFor(base))
        if (byPath.has(c)) return { kind: "file", path: c };
    }
    return { kind: "unresolved" };
  };
}

export function buildFileGraph(
  workspace: WorkspaceInfo,
  files: ScannedFile[],
): FileGraphResult {
  const byPath = new Set(files.map((f) => f.path));
  const resolve = createSpecifierResolver(workspace, byPath);

  const dependentsOf = new Map<string, Set<string>>();
  const valueDependentsOf = new Map<string, Set<string>>();
  const dependenciesOf = new Map<string, Set<string>>();
  let edges = 0;
  let externalImports = 0;
  let unresolvedImports = 0;

  for (const file of files) {
    for (const imp of file.imports) {
      const resolved = resolve(file.path, imp.specifier);
      if (resolved.kind === "external") {
        externalImports += 1;
        continue;
      }
      if (resolved.kind === "unresolved") {
        unresolvedImports += 1;
        continue;
      }
      const target = resolved.path;
      if (target === file.path) continue; // self-import via index barrels
      let deps = dependenciesOf.get(file.path);
      if (deps === undefined) dependenciesOf.set(file.path, (deps = new Set()));
      if (!deps.has(target)) {
        deps.add(target);
        edges += 1;
      }
      let dependents = dependentsOf.get(target);
      if (dependents === undefined)
        dependentsOf.set(target, (dependents = new Set()));
      dependents.add(file.path);
      if (!imp.typeOnly) {
        let valueDeps = valueDependentsOf.get(target);
        if (valueDeps === undefined)
          valueDependentsOf.set(target, (valueDeps = new Set()));
        valueDeps.add(file.path);
      }
    }
  }

  // Transitive dependents: reverse BFS from each file over dependent edges.
  const transitiveCount = (start: string): number => {
    const seen = new Set<string>([start]);
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      if (current === undefined) break;
      for (const dep of dependentsOf.get(current) ?? []) {
        if (!seen.has(dep)) {
          seen.add(dep);
          queue.push(dep);
        }
      }
    }
    return seen.size - 1;
  };

  const perFile = new Map<string, FileGraphEntry>();
  for (const file of files) {
    const dependents = dependentsOf.get(file.path)?.size ?? 0;
    const valueDependents = valueDependentsOf.get(file.path)?.size ?? 0;
    perFile.set(file.path, {
      dependents,
      typeOnlyDependents: dependents - valueDependents,
      transitiveDependents: dependents === 0 ? 0 : transitiveCount(file.path),
      dependencies: dependenciesOf.get(file.path)?.size ?? 0,
    });
  }

  return {
    perFile,
    files: files.length,
    edges,
    externalImports,
    unresolvedImports,
  };
}
