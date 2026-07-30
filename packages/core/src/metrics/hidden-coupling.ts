import type { PackageGraph } from "../graph/package-graph.js";
import type { CouplingPair, CouplingResult } from "./coupling.js";

/**
 * 隠れた結合（docs/00-vision.md 賭け 1・2、docs/04-metrics.md §C）。
 *
 * 依存グラフに辺がないのに繰り返し共変更されるパッケージ対は、
 * 構造に現れない結合＝変更時に見落とされるリスクである。
 * 辺があるものは「自明な結合」として区別する。
 *
 * Phase 2 では宣言 + import の依存グラフと突き合わせる。
 * Phase 3 で型グラフ（シンボル単位）に置き換え、精度を上げる。
 */

export type CouplingKind = "hidden" | "type-only" | "declared-only" | "obvious";

export interface PackageCouplingEdge extends CouplingPair {
  kind: CouplingKind;
  /** 依存の向き（グラフ上の辺）。双方向なら "both"、辺がなければ null */
  dependencyDirection: "a->b" | "b->a" | "both" | null;
}

function classify(
  pair: CouplingPair,
  graph: PackageGraph,
): PackageCouplingEdge {
  const edgeAB = graph.edges.find((e) => e.from === pair.a && e.to === pair.b);
  const edgeBA = graph.edges.find((e) => e.from === pair.b && e.to === pair.a);

  const direction =
    edgeAB !== undefined && edgeBA !== undefined
      ? "both"
      : edgeAB !== undefined
        ? "a->b"
        : edgeBA !== undefined
          ? "b->a"
          : null;

  let kind: CouplingKind;
  if (direction === null) {
    // 依存グラフに辺がない ＝ 隠れた結合
    kind = "hidden";
  } else {
    const edges = [edgeAB, edgeBA].filter((e) => e !== undefined);
    if (edges.every((e) => !e.imported)) {
      // 宣言はあるが誰も import していない
      kind = "declared-only";
    } else if (edges.every((e) => !e.imported || e.typeOnly)) {
      // 型でしか繋がっていない（値の依存がない）
      kind = "type-only";
    } else {
      kind = "obvious";
    }
  }
  return { ...pair, kind, dependencyDirection: direction };
}

export interface HiddenCouplingResult {
  /** 分類済みのパッケージ共変更（degree 降順） */
  edges: PackageCouplingEdge[];
  /** 依存グラフに辺がないもののみ */
  hidden: PackageCouplingEdge[];
}

export function classifyPackageCoupling(
  coupling: CouplingResult,
  graph: PackageGraph,
): HiddenCouplingResult {
  const edges = coupling.pairs.map((pair) => classify(pair, graph));
  return {
    edges,
    hidden: edges.filter((e) => e.kind === "hidden"),
  };
}
