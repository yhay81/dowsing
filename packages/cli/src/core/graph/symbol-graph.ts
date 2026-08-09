import type { ScannedFile } from "../ast/scan.js";
import type { WorkspaceInfo } from "../discover/workspace.js";
import { createSpecifierResolver } from "./file-graph.js";

/**
 * シンボルレベル爆風半径（docs/04-metrics.md §B-3「symbol-level blast radius」）。
 *
 * ファイル粒度の依存数は「このファイルの契約が変わると何ファイルに届くか」の
 * 上界でしかない。実際に届く範囲は**どの export を変えるか**で決まる —
 * 40 ファイルが import するファイルでも、そのうち 38 が参照するのは型 1 つで、
 * 変えようとしている関数の参照者は 2 ファイルかもしれない。編集直前の
 * エージェント（や人間）に必要なのはこの分解であって、合計値ではない。
 *
 * これは「変更が起きたときの露出」という条件付きの観測値である。
 * 「高い到達 = 将来編集される」という予測は自前の検証で否定済みであり
 * （docs/04 §B-3 の負の結果）、そのような主張には決して使わないこと。
 *
 * 解決は file-graph と同じ静的 resolver を共有する。tsconfig の path alias と
 * dynamic import は追えない（既知の限界）。数えられなかった分は診断値
 * （unresolvedImports）として出力に含め、黙って欠測にしない。
 */

export interface SymbolReach {
  /** 公開名（default export は "default"） */
  name: string;
  /** `export type` 宣言か */
  typeOnly: boolean;
  /** re-export なら取り込み元の解決済みパス（自前宣言なら null） */
  reExportFrom: string | null;
  /** この名前を直接 import するファイル数（`export {x} from` による参照も含む） */
  importers: number;
  /** うち type-only で import するファイル数（露出はコンパイル時のみ） */
  typeOnlyImporters: number;
  /** 参照ファイルの例（パス昇順、上限あり） */
  importerSamples: string[];
  /** この名前を名指しで re-export するファイル（barrel — 到達はさらに先へ続く） */
  reExportedBy: string[];
}

export interface FileImpact {
  path: string;
  package: string | null;
  /** export 表（importers 降順） */
  exports: SymbolReach[];
  /**
   * `import * as ns` でこのファイルを包括参照するファイル数。
   * どの export を使っているかは静的には分からないので、全 export に
   * 効きうる参照として別枠で数える。
   */
  namespaceImporters: number;
  /** `export * from` でこのファイルを丸ごと re-export するファイル */
  starReExporters: string[];
  /**
   * どの経路（名指し import / namespace / re-export）でも参照が見つからなかった
   * export。「静的解決で参照者が見つからない」以上の主張はしないこと —
   * alias・dynamic import・パッケージ外の消費者は見えていない。
   */
  unreferencedExports: string[];
}

export interface SymbolGraphResult {
  impacts: FileImpact[];
  /** 対象に一致しなかった入力パス */
  unknownTargets: string[];
  /** resolver の既知の穴の大きさ（file-graph と同じ定義） */
  unresolvedImports: number;
  externalImports: number;
}

const IMPORTER_SAMPLE_LIMIT = 8;

/** 対象ファイル群の export ごとの到達を数える */
export function computeSymbolImpacts(
  workspace: WorkspaceInfo,
  files: readonly ScannedFile[],
  targets: readonly string[],
): SymbolGraphResult {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const targetSet = new Set(targets.filter((t) => byPath.has(t)));
  const unknownTargets = targets.filter((t) => !byPath.has(t));
  const resolve = createSpecifierResolver(workspace, new Set(byPath.keys()));

  // target path → symbol name → importer file の集合（all / value）
  const importersOf = new Map<string, Map<string, Set<string>>>();
  const valueImportersOf = new Map<string, Map<string, Set<string>>>();
  const namespaceImportersOf = new Map<string, Set<string>>();
  const reExportersOf = new Map<string, Map<string, Set<string>>>();
  const starReExportersOf = new Map<string, Set<string>>();
  let unresolvedImports = 0;
  let externalImports = 0;

  const bucket = (
    map: Map<string, Map<string, Set<string>>>,
    target: string,
    symbol: string,
  ): Set<string> => {
    let bySymbol = map.get(target);
    if (bySymbol === undefined) map.set(target, (bySymbol = new Map()));
    let set = bySymbol.get(symbol);
    if (set === undefined) bySymbol.set(symbol, (set = new Set()));
    return set;
  };

  for (const file of files) {
    // 診断カウンタは file-graph と同じ入力（file.imports）から数える。
    // importBindings は export * や副作用 import を含まないので、そちらで
    // 数えるとドキュメントの「file-graph と同じ定義」が嘘になる
    for (const imp of file.imports) {
      const resolved = resolve(file.path, imp.specifier);
      if (resolved.kind === "external") externalImports += 1;
      else if (resolved.kind === "unresolved") unresolvedImports += 1;
    }
    for (const binding of file.importBindings) {
      const resolved = resolve(file.path, binding.specifier);
      if (resolved.kind !== "file") continue;
      const target = resolved.path;
      if (target === file.path || !targetSet.has(target)) continue;
      for (const symbol of binding.symbols) {
        if (symbol.name === "*") {
          let set = namespaceImportersOf.get(target);
          if (set === undefined)
            namespaceImportersOf.set(target, (set = new Set()));
          set.add(file.path);
          continue;
        }
        bucket(importersOf, target, symbol.name).add(file.path);
        if (!symbol.typeOnly)
          bucket(valueImportersOf, target, symbol.name).add(file.path);
      }
    }
    // 名指しの re-export（`export { foo } from './x'`）は barrel としても記録する
    for (const exp of file.exports) {
      if (exp.from === null || exp.importedName === null) continue;
      const resolved = resolve(file.path, exp.from);
      if (resolved.kind !== "file") continue;
      if (resolved.path === file.path || !targetSet.has(resolved.path))
        continue;
      bucket(reExportersOf, resolved.path, exp.importedName).add(file.path);
    }
    for (const specifier of file.exportStars) {
      const resolved = resolve(file.path, specifier);
      if (resolved.kind !== "file") continue;
      if (resolved.path === file.path || !targetSet.has(resolved.path))
        continue;
      let set = starReExportersOf.get(resolved.path);
      if (set === undefined)
        starReExportersOf.set(resolved.path, (set = new Set()));
      set.add(file.path);
    }
  }

  const impacts: FileImpact[] = [];
  for (const target of targetSet) {
    const file = byPath.get(target);
    if (file === undefined) continue;
    const bySymbol = importersOf.get(target);
    const valueBySymbol = valueImportersOf.get(target);
    const reExports = reExportersOf.get(target);
    const namespaceImporters = namespaceImportersOf.get(target)?.size ?? 0;
    const starReExporters = [...(starReExportersOf.get(target) ?? [])].sort();

    const exports: SymbolReach[] = file.exports.map((exp) => {
      const importerSet = bySymbol?.get(exp.name) ?? new Set<string>();
      const valueSet = valueBySymbol?.get(exp.name) ?? new Set<string>();
      const reExportedBy = [...(reExports?.get(exp.name) ?? [])].sort();
      const fromResolved = exp.from === null ? null : resolve(target, exp.from);
      return {
        name: exp.name,
        typeOnly: exp.typeOnly,
        reExportFrom:
          fromResolved !== null && fromResolved.kind === "file"
            ? fromResolved.path
            : (exp.from ?? null),
        importers: importerSet.size,
        typeOnlyImporters: importerSet.size - valueSet.size,
        importerSamples: [...importerSet]
          .sort()
          .slice(0, IMPORTER_SAMPLE_LIMIT),
        reExportedBy,
      };
    });
    exports.sort(
      (a, b) => b.importers - a.importers || a.name.localeCompare(b.name),
    );

    const unreferencedExports = exports
      .filter(
        (e) =>
          e.importers === 0 &&
          e.reExportedBy.length === 0 &&
          namespaceImporters === 0 &&
          // `export * from` は default を再輸出しない（AllButDefault）ので、
          // star re-exporter の存在は default の参照経路にならない
          (starReExporters.length === 0 || e.name === "default"),
      )
      .map((e) => e.name);

    impacts.push({
      path: target,
      package: file.package,
      exports,
      namespaceImporters,
      starReExporters,
      unreferencedExports,
    });
  }
  impacts.sort((a, b) => a.path.localeCompare(b.path));

  return { impacts, unknownTargets, unresolvedImports, externalImports };
}
