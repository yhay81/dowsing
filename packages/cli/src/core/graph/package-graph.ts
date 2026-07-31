import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ScannedFile } from "../ast/scan.js";
import type { WorkspaceInfo } from "../discover/workspace.js";

/**
 * パッケージ依存グラフ（docs/00-vision.md 賭け 2 / 賭け 5）。
 *
 * 2 種類の辺を区別する:
 * - declared: package.json の dependencies 群に宣言された依存
 * - imported: 実際に import されている依存（oxc の module 情報から解決）
 * 「宣言だけあって import されない」= 不要依存、
 * 「import はあるが宣言がない」= phantom dependency として検出できる。
 *
 * dependency-cruiser は採用しない（docs/06-stack.md 参照）。
 * 既に全ファイルを oxc でパースしており import 情報が追加コストなしで取れるため。
 */

export interface PackageEdge {
  from: string;
  to: string;
  /** package.json に宣言されている */
  declared: boolean;
  /** 実際に import している */
  imported: boolean;
  /** import しているファイル数 */
  importingFiles: number;
  /** すべて type-only import か（値の依存がない） */
  typeOnly: boolean;
}

export interface PackageGraph {
  /** ワークスペース内パッケージ名の集合 */
  nodes: string[];
  edges: PackageEdge[];
  /** from → to の隣接（宣言 or import のいずれかで繋がっていれば true） */
  has: (from: string, to: string) => boolean;
}

interface ManifestDeps {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

/**
 * import 指定子からワークスペースパッケージ名を解決する。
 * `@scope/pkg/sub/path` のようなサブパス import も親パッケージへ解決する。
 */
export function resolveWorkspacePackage(
  specifier: string,
  packageNames: Set<string>,
): string | null {
  if (specifier.startsWith(".") || specifier.startsWith("/")) return null;
  if (packageNames.has(specifier)) return specifier;
  const parts = specifier.split("/");
  // @scope/name まで、または name まで
  const base = specifier.startsWith("@")
    ? parts.slice(0, 2).join("/")
    : (parts[0] ?? "");
  return packageNames.has(base) ? base : null;
}

export async function buildPackageGraph(
  workspace: WorkspaceInfo,
  files: ScannedFile[],
): Promise<PackageGraph> {
  const names = new Set(workspace.packages.map((p) => p.name));
  const edges = new Map<string, PackageEdge>();
  const key = (from: string, to: string): string => `${from}\0${to}`;

  const edge = (from: string, to: string): PackageEdge => {
    let e = edges.get(key(from, to));
    if (e === undefined) {
      e = {
        from,
        to,
        declared: false,
        imported: false,
        importingFiles: 0,
        typeOnly: true,
      };
      edges.set(key(from, to), e);
    }
    return e;
  };

  // 1. 宣言依存（package.json）
  for (const pkg of workspace.packages) {
    let manifest: ManifestDeps;
    try {
      manifest = JSON.parse(
        await readFile(join(pkg.dir, "package.json"), "utf8"),
      ) as ManifestDeps;
    } catch {
      continue;
    }
    const declared = new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ]);
    for (const dep of declared) {
      if (!names.has(dep) || dep === pkg.name) continue;
      edge(pkg.name, dep).declared = true;
    }
  }

  // 2. 実 import 依存（oxc の module 情報）
  for (const file of files) {
    if (file.package === null) continue;
    for (const imp of file.imports) {
      const target = resolveWorkspacePackage(imp.specifier, names);
      if (target === null || target === file.package) continue;
      const e = edge(file.package, target);
      e.imported = true;
      e.importingFiles += 1;
      if (!imp.typeOnly) e.typeOnly = false;
    }
  }

  const edgeList = [...edges.values()].sort(
    (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );
  const adjacency = new Set(edgeList.map((e) => key(e.from, e.to)));
  return {
    nodes: [...names].sort(),
    edges: edgeList,
    has: (from: string, to: string): boolean =>
      adjacency.has(key(from, to)) || adjacency.has(key(to, from)),
  };
}
