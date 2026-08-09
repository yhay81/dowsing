import { describe, expect, it } from "vite-plus/test";
import { analyzeSource } from "../src/core/ast/metrics.js";
import type { ScannedFile } from "../src/core/ast/scan.js";
import type { WorkspaceInfo } from "../src/core/discover/workspace.js";
import { computeSymbolImpacts } from "../src/core/graph/symbol-graph.js";

/**
 * 実ソースを oxc でパースして組み立てる（収集とグラフを一気通貫で検証する）。
 * 依存の絵:
 *
 *   lib.ts  <─named── user1.ts (alpha 値, Gamma 型)
 *           <─named── user2.ts (default, Gamma 型)
 *           <──ns───  ns.ts    (import * as lib)
 *           <─re-ex── barrel.ts (export { alpha as first } from)
 *   other.ts <─star── barrel.ts (export * from)
 *   standalone.ts     (誰も参照しない)
 */

const workspace: WorkspaceInfo = {
  root: "/repo",
  manager: "pnpm",
  tools: { turborepo: false, nx: false, vitePlus: false },
  packages: [
    {
      name: "root",
      relDir: ".",
      dir: "/repo",
      version: null,
      private: true,
      hasTsconfig: true,
    },
  ],
};

function scanned(path: string, source: string): ScannedFile {
  return { ...analyzeSource(path, source), path, package: "root" };
}

const files: ScannedFile[] = [
  scanned(
    "src/lib.ts",
    `export function alpha(): number { return 1; }
export const beta = 2;
export type Gamma = string;
export default function main(): void {}
export function unused(): void {}
`,
  ),
  scanned(
    "src/user1.ts",
    `import { alpha, type Gamma } from "./lib.js";
export const x: Gamma = String(alpha());
`,
  ),
  scanned(
    "src/user2.ts",
    `import def from "./lib.js";
import type { Gamma } from "./lib.js";
export const y: Gamma = String(def);
`,
  ),
  scanned(
    "src/ns.ts",
    `import * as lib from "./lib.js";
export const z = lib.beta;
`,
  ),
  scanned(
    "src/barrel.ts",
    `export { alpha as first } from "./lib.js";
export * from "./other.js";
`,
  ),
  scanned("src/other.ts", `export const omega = 1;\n`),
  scanned("src/standalone.ts", `export const lonely = 1;\n`),
  // `export * as ns from` — oxc では importName kind "All"（レビューで検出した穴）
  scanned("src/target.ts", `export const used = 1;\n`),
  scanned("src/hubns.ts", `export * as target from "./target.js";\n`),
  // 宣言マージ: interface + const の同名 export
  scanned(
    "src/merged.ts",
    `export interface Foo {
  a: number;
}
export const Foo = { a: 1 };
`,
  ),
  scanned(
    "src/merged-user.ts",
    `import { Foo } from "./merged.js";
export const m = Foo.a;
`,
  ),
  // default は export * では再輸出されない（AllButDefault）
  scanned(
    "src/deffile.ts",
    `const d = 1;
export default d;
export const named = 2;
`,
  ),
  scanned("src/starbarrel.ts", `export * from "./deffile.js";\n`),
];

describe("computeSymbolImpacts", () => {
  const result = computeSymbolImpacts(workspace, files, [
    "src/lib.ts",
    "src/other.ts",
    "src/standalone.ts",
    "src/nonexistent.ts",
    "src/target.ts",
    "src/merged.ts",
    "src/deffile.ts",
  ]);
  const impact = (path: string) => result.impacts.find((i) => i.path === path);
  const reach = (path: string, name: string) =>
    impact(path)?.exports.find((e) => e.name === name);

  it("export ごとの直接参照者を数える（re-export 元の名前で数える）", () => {
    const alpha = reach("src/lib.ts", "alpha");
    // user1 の値 import + barrel の名指し re-export
    expect(alpha?.importers).toBe(2);
    expect(alpha?.typeOnlyImporters).toBe(0);
    expect(alpha?.reExportedBy).toEqual(["src/barrel.ts"]);
    expect(alpha?.importerSamples).toContain("src/user1.ts");
  });

  it("型のみの参照はコンパイル時露出として分離する", () => {
    const gamma = reach("src/lib.ts", "Gamma");
    expect(gamma?.importers).toBe(2); // user1 + user2
    expect(gamma?.typeOnlyImporters).toBe(2);
    expect(gamma?.typeOnly).toBe(true);
  });

  it("default export は 'default' として数える", () => {
    const def = reach("src/lib.ts", "default");
    expect(def?.importers).toBe(1); // user2
    expect(def?.typeOnlyImporters).toBe(0);
  });

  it("namespace import は包括参照として別枠で数える", () => {
    expect(impact("src/lib.ts")?.namespaceImporters).toBe(1); // ns.ts
    // beta 自体の名指し importer は 0（ns 経由の参照は静的に特定できない）
    expect(reach("src/lib.ts", "beta")?.importers).toBe(0);
  });

  it("namespace 参照があるファイルでは unreferenced を主張しない", () => {
    // unused も beta も名指し参照ゼロだが、ns.ts が全 export に到達しうる
    expect(impact("src/lib.ts")?.unreferencedExports).toEqual([]);
  });

  it("export * の丸ごと re-export を記録し、unreferenced を抑える", () => {
    const other = impact("src/other.ts");
    expect(other?.starReExporters).toEqual(["src/barrel.ts"]);
    expect(other?.unreferencedExports).toEqual([]);
  });

  it("どの経路でも参照が見つからない export だけを unreferenced とする", () => {
    expect(impact("src/standalone.ts")?.unreferencedExports).toEqual([
      "lonely",
    ]);
  });

  it("走査に存在しないパスは unknownTargets に返す", () => {
    expect(result.unknownTargets).toEqual(["src/nonexistent.ts"]);
  });

  it("`export * as ns from` は namespace 包括参照として数える（oxc kind 'All'）", () => {
    const target = impact("src/target.ts");
    expect(target?.namespaceImporters).toBe(1); // hubns.ts
    // 静的な参照経路が存在するので unreferenced と主張しない
    expect(target?.unreferencedExports).toEqual([]);
  });

  it("宣言マージ（interface + const）は値が勝つ（型 export と誤表示しない）", () => {
    const foo = reach("src/merged.ts", "Foo");
    expect(foo?.typeOnly).toBe(false);
    expect(foo?.importers).toBe(1); // merged-user.ts（値参照）
    expect(foo?.typeOnlyImporters).toBe(0);
  });

  it("default は export * で再輸出されないので star があっても unreferenced になる", () => {
    const def = impact("src/deffile.ts");
    expect(def?.starReExporters).toEqual(["src/starbarrel.ts"]);
    // named は star 経由の参照経路があるが、default にその経路はない
    expect(def?.unreferencedExports).toEqual(["default"]);
  });

  it("export は importers 降順で並ぶ", () => {
    const names = impact("src/lib.ts")?.exports.map((e) => e.name) ?? [];
    expect(names[0]).toBe("alpha"); // importers 2 で先頭グループ
  });
});
