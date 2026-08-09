import { describe, expect, it } from "vite-plus/test";
import type { ScannedFile } from "../src/core/ast/scan.js";
import type { WorkspaceInfo } from "../src/core/discover/workspace.js";
import { buildFileGraph } from "../src/core/graph/file-graph.js";
import type { ModuleImport } from "../src/core/ast/metrics.js";

/**
 * Hand-derived expectations over a synthetic workspace, same discipline as
 * change-pattern.test.ts. The dependency picture:
 *
 *   a/src/index.ts ──value──> a/src/util.ts ──value──> b/src/index.ts ─┐
 *        │                                        ^───────────────────┘
 *        └────type────> a/src/types.ts (imports './missing' -> unresolved)
 */

const workspace: WorkspaceInfo = {
  root: "/repo",
  manager: "pnpm",
  tools: { turborepo: false, nx: false, vitePlus: false },
  packages: [
    {
      name: "@x/a",
      relDir: "packages/a",
      dir: "/repo/packages/a",
      version: null,
      private: true,
      hasTsconfig: true,
    },
    {
      name: "@x/b",
      relDir: "packages/b",
      dir: "/repo/packages/b",
      version: null,
      private: true,
      hasTsconfig: true,
    },
  ],
};

function file(
  path: string,
  pkg: string | null,
  imports: ModuleImport[],
): ScannedFile {
  return {
    path,
    package: pkg,
    lines: 10,
    loc: 8,
    cyclomatic: { total: 1, max: 1 },
    cognitive: { total: 0, max: 0 },
    functions: [],
    commentLines: 1,
    blankLines: 1,
    imports,
    importBindings: [],
    exports: [],
    exportStars: [],
    parseErrors: 0,
  };
}

const files: ScannedFile[] = [
  file("packages/a/src/index.ts", "@x/a", [
    // NodeNext-style explicit .js resolves to the .ts source
    { specifier: "./util.js", typeOnly: false },
    { specifier: "./types", typeOnly: true },
  ]),
  file("packages/a/src/util.ts", "@x/a", [
    { specifier: "external-lib", typeOnly: false },
    { specifier: "@/aliased", typeOnly: false }, // tsconfig alias — external bucket
    { specifier: "@x/b", typeOnly: false }, // workspace entry resolution
  ]),
  file("packages/a/src/types.ts", "@x/a", [
    { specifier: "./missing", typeOnly: false }, // relative miss — unresolved
  ]),
  file("packages/b/src/index.ts", "@x/b", [
    { specifier: "@x/a/src/util.js", typeOnly: false }, // subpath + .js mapping
  ]),
];

describe("buildFileGraph", () => {
  const graph = buildFileGraph(workspace, files);
  const entry = (path: string) => graph.perFile.get(path);

  it("resolves relative, NodeNext .js, and workspace-package specifiers", () => {
    // a/index -> util, a/index -> types, util -> b/index, b/index -> util
    expect(graph.edges).toBe(4);
    expect(graph.externalImports).toBe(2); // external-lib + @/aliased
    expect(graph.unresolvedImports).toBe(1); // ./missing
  });

  it("counts direct and type-only dependents", () => {
    const util = entry("packages/a/src/util.ts");
    expect(util?.dependents).toBe(2); // a/index + b/index
    expect(util?.typeOnlyDependents).toBe(0);
    const types = entry("packages/a/src/types.ts");
    expect(types?.dependents).toBe(1);
    expect(types?.typeOnlyDependents).toBe(1); // imported with `import type` only
  });

  it("counts transitive dependents and survives the cycle", () => {
    // util <-> b/index form a cycle through the workspace entry.
    expect(entry("packages/a/src/util.ts")?.transitiveDependents).toBe(2);
    expect(entry("packages/b/src/index.ts")?.transitiveDependents).toBe(2);
    expect(entry("packages/a/src/index.ts")?.transitiveDependents).toBe(0);
  });

  it("counts resolved outgoing dependencies only", () => {
    expect(entry("packages/a/src/index.ts")?.dependencies).toBe(2);
    expect(entry("packages/a/src/util.ts")?.dependencies).toBe(1); // externals excluded
    expect(entry("packages/a/src/types.ts")?.dependencies).toBe(0);
  });
});
