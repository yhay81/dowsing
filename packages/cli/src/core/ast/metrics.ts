import { parseSync } from "oxc-parser";

/**
 * oxc-parser（構文のみ・高速パス）による複雑度メトリクス。
 * 式の定義は docs/04-metrics.md §A に従う:
 * - LoC: コメント・空行を除いた実効行数
 * - Cyclomatic: 決定点 +1（ESLint complexity 相当）
 * - Cognitive: SonarSource の Cognitive Complexity 仕様の自前実装。
 *   ライセンス（SSALv1）の観点から eslint-plugin-sonarjs は依存に取り込まず、
 *   公開仕様（G. Ann Campbell, 2017）に基づき主要ルールを実装する。
 *   簡略化: ネストした関数のスコアはその関数自身に帰属させ、
 *   ファイル値は全関数＋トップレベルの合計とする。
 */

export interface FunctionMetric {
  name: string;
  startLine: number;
  endLine: number;
  params: number;
  cyclomatic: number;
  cognitive: number;
}

/** import / export ... from / dynamic import の参照先 */
export interface ModuleImport {
  /** 記述されたモジュール指定子（未解決） */
  specifier: string;
  /** `import type` / `export type` のみか（Phase 3 の型依存判定の布石） */
  typeOnly: boolean;
}

/**
 * シンボル単位の import（シンボル爆風半径の材料。docs/04-metrics.md §B-3）。
 * `name` は参照先の公開名: default import は "default"、
 * namespace import（`import * as ns`）は "*"（全 export の包括参照）。
 */
export interface ImportedSymbol {
  name: string;
  typeOnly: boolean;
}

export interface ImportBinding {
  specifier: string;
  symbols: ImportedSymbol[];
}

/** このファイルが公開するシンボル */
export interface ExportedSymbol {
  /** 公開名。default export は "default" */
  name: string;
  /** `export type` / type re-export か */
  typeOnly: boolean;
  /** re-export の取り込み元指定子（自前宣言なら null） */
  from: string | null;
  /** re-export 元での名前（`export { foo as bar } from` の foo）。自前宣言なら null */
  importedName: string | null;
}

export interface FileAstMetrics {
  /** 総行数 */
  lines: number;
  /** 実効 LoC（コメント・空行除く） */
  loc: number;
  commentLines: number;
  blankLines: number;
  cyclomatic: { total: number; max: number };
  cognitive: { total: number; max: number };
  functions: FunctionMetric[];
  imports: ModuleImport[];
  /** シンボル単位の import（specifier ごと）。爆風半径の計算材料 */
  importBindings: ImportBinding[];
  /** このファイルの export 表 */
  exports: ExportedSymbol[];
  /** `export * from` の取り込み元指定子 */
  exportStars: string[];
  parseErrors: number;
}

interface SymbolName {
  kind?: string;
  name?: string | null;
}

interface ModuleRecord {
  staticImports?: {
    moduleRequest?: { value?: string };
    entries?: { importName?: SymbolName; isType?: boolean }[];
  }[];
  staticExports?: {
    entries?: {
      exportName?: SymbolName;
      importName?: SymbolName;
      moduleRequest?: { value?: string };
      isType?: boolean;
    }[];
  }[];
}

/**
 * import / export ... from を収集する。
 * dependency-cruiser を使わず oxc の module 情報を使う理由は docs/06-stack.md を参照
 * （既にパース済みで追加コストがなく、実測で 3 倍近く速い）。
 * dynamic import はモジュール指定子が定数とは限らないためここでは扱わない。
 */
function collectImports(moduleRecord: unknown): ModuleImport[] {
  const record = moduleRecord as ModuleRecord | undefined;
  const found = new Map<string, boolean>(); // specifier → typeOnly
  const add = (specifier: string | undefined, typeOnly: boolean): void => {
    if (specifier === undefined || specifier === "") return;
    const prev = found.get(specifier);
    // 同じ指定子に値 import が 1 つでもあれば値依存として扱う
    found.set(specifier, prev === undefined ? typeOnly : prev && typeOnly);
  };
  for (const imp of record?.staticImports ?? []) {
    const entries = imp.entries ?? [];
    // entries が空 = `import "x"` の副作用 import（値依存）
    const typeOnly =
      entries.length > 0 && entries.every((e) => e.isType === true);
    add(imp.moduleRequest?.value, typeOnly);
  }
  for (const exp of record?.staticExports ?? []) {
    for (const entry of exp.entries ?? []) {
      if (entry.moduleRequest?.value === undefined) continue;
      add(entry.moduleRequest.value, entry.isType === true);
    }
  }
  return [...found].map(([specifier, typeOnly]) => ({ specifier, typeOnly }));
}

/** oxc の importName / exportName を公開名の文字列に正規化する */
function symbolNameOf(name: SymbolName | undefined): string | null {
  if (name === undefined) return null;
  if (name.kind === "Name")
    return typeof name.name === "string" ? name.name : null;
  if (name.kind === "Default") return "default";
  if (name.kind === "NamespaceObject") return "*";
  return null;
}

/**
 * シンボル単位の import を収集する（爆風半径の材料）。
 * `export { foo } from './x'` も x.foo への参照なのでここに含める。
 * `export * from './x'` は名前を持たないため含めない（exportStars が持つ）。
 */
function collectImportBindings(moduleRecord: unknown): ImportBinding[] {
  const record = moduleRecord as ModuleRecord | undefined;
  // specifier → name → typeOnly（同じ名前に値参照が 1 つでもあれば値参照）
  const bySpecifier = new Map<string, Map<string, boolean>>();
  const add = (
    specifier: string | undefined,
    name: string | null,
    typeOnly: boolean,
  ): void => {
    if (specifier === undefined || specifier === "" || name === null) return;
    let symbols = bySpecifier.get(specifier);
    if (symbols === undefined)
      bySpecifier.set(specifier, (symbols = new Map()));
    const prev = symbols.get(name);
    symbols.set(name, prev === undefined ? typeOnly : prev && typeOnly);
  };
  for (const imp of record?.staticImports ?? []) {
    for (const e of imp.entries ?? []) {
      add(
        imp.moduleRequest?.value,
        symbolNameOf(e.importName),
        e.isType === true,
      );
    }
  }
  for (const exp of record?.staticExports ?? []) {
    for (const e of exp.entries ?? []) {
      if (e.moduleRequest?.value === undefined) continue;
      if (e.importName?.kind === "AllButDefault") continue; // export * — 名前なし
      // `export * as ns from` は oxc では kind "All"。意味は
      // `import * as ns; export { ns }` と同じ包括参照なので "*" に写す
      const name =
        e.importName?.kind === "All" ? "*" : symbolNameOf(e.importName);
      add(e.moduleRequest.value, name, e.isType === true);
    }
  }
  return [...bySpecifier].map(([specifier, symbols]) => ({
    specifier,
    symbols: [...symbols].map(([name, typeOnly]) => ({ name, typeOnly })),
  }));
}

/** export 表と `export * from` の取り込み元を収集する */
function collectExports(moduleRecord: unknown): {
  exports: ExportedSymbol[];
  exportStars: string[];
} {
  const record = moduleRecord as ModuleRecord | undefined;
  const stars = new Set<string>();
  // 宣言マージ（`export interface Foo` + `export const Foo`）は entry が
  // 名前ごとに複数来る。値宣言が 1 つでもあれば typeOnly=false（AND で合成、
  // collectImportBindings と同じ規則）。先勝ちにすると「型 export なのに
  // 値 importer がいる」という自己矛盾した表示になる
  const seen = new Map<string, ExportedSymbol>();
  for (const exp of record?.staticExports ?? []) {
    for (const e of exp.entries ?? []) {
      if (e.importName?.kind === "AllButDefault") {
        if (e.moduleRequest?.value !== undefined)
          stars.add(e.moduleRequest.value);
        continue;
      }
      const name = symbolNameOf(e.exportName);
      if (name === null) continue;
      const typeOnly = e.isType === true;
      const prev = seen.get(name);
      if (prev !== undefined) {
        prev.typeOnly = prev.typeOnly && typeOnly;
        continue;
      }
      seen.set(name, {
        name,
        typeOnly,
        from: e.moduleRequest?.value ?? null,
        importedName:
          e.moduleRequest?.value === undefined
            ? null
            : symbolNameOf(e.importName),
      });
    }
  }
  return { exports: [...seen.values()], exportStars: [...stars] };
}

interface AstNode {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

interface Counter {
  cyclomatic: number;
  cognitive: number;
}

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

const LOOP_TYPES = new Set([
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

function isNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

function lineOfOffset(lineStarts: number[], offset: number): number {
  // 二分探索: offset を含む行番号（1-indexed）
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((lineStarts[mid] ?? 0) <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

export function analyzeSource(
  filePath: string,
  source: string,
): FileAstMetrics {
  const result = parseSync(filePath, source);

  // --- LoC: コメント範囲を空白化したソースで数える ---
  // oxc の span は UTF-16 コードユニット単位。`[...source]` はコードポイント
  // 単位に分割してしまい、サロゲートペア（絵文字など）を1つ手前に含む行から
  // 位置がずれる。split("") は UTF-16 単位なので span とそのまま噛み合う。
  const chars = source.split("");
  for (const comment of result.comments) {
    for (let i = comment.start; i < comment.end && i < chars.length; i += 1) {
      if (chars[i] !== "\n") chars[i] = " ";
    }
  }
  const maskedLines = chars.join("").split("\n");
  const originalLines = source.split("\n");
  // 末尾改行による最終空要素は行として数えない
  const lineCount =
    originalLines[originalLines.length - 1] === ""
      ? originalLines.length - 1
      : originalLines.length;
  let loc = 0;
  let blankLines = 0;
  for (let i = 0; i < lineCount; i += 1) {
    const orig = (originalLines[i] ?? "").trim();
    const masked = (maskedLines[i] ?? "").trim();
    if (orig === "") blankLines += 1;
    else if (masked !== "") loc += 1;
  }
  const commentLines = lineCount - loc - blankLines;

  const lineStarts: number[] = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === "\n") lineStarts.push(i + 1);
  }

  // --- 複雑度 ---
  const moduleCounter: Counter = { cyclomatic: 0, cognitive: 0 };
  const functions: FunctionMetric[] = [];
  const counterStack: Counter[] = [];
  const top = (): Counter =>
    counterStack[counterStack.length - 1] ?? moduleCounter;

  const functionName = (node: AstNode, hint: string | null): string => {
    const id = node["id"];
    if (isNode(id) && typeof id["name"] === "string") return id["name"];
    return hint ?? "<anonymous>";
  };

  /**
   * @param nesting Cognitive Complexity のネストレベル
   * @param nameHint 関数式に与える名前（親の代入先など）
   * @param isElseIf else-if チェーン中の IfStatement か（フラット +1 になる）
   */
  const visit = (
    value: unknown,
    nesting: number,
    nameHint: string | null,
    isElseIf: boolean,
  ): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, nesting, null, false);
      return;
    }
    if (!isNode(value)) return;
    const node = value;

    if (FUNCTION_TYPES.has(node.type)) {
      const params = Array.isArray(node["params"])
        ? (node["params"] as unknown[]).length
        : 0;
      const counter: Counter = { cyclomatic: 1, cognitive: 0 };
      counterStack.push(counter);
      // ネストした関数の内部は +1 のネストで数える（Campbell 仕様）
      const bodyNesting = counterStack.length > 1 ? nesting + 1 : 0;
      visit(node["params"], bodyNesting, null, false);
      visit(node["body"], bodyNesting, null, false);
      counterStack.pop();
      functions.push({
        name: functionName(node, nameHint),
        startLine: lineOfOffset(lineStarts, node.start),
        endLine: lineOfOffset(lineStarts, node.end),
        params,
        cyclomatic: counter.cyclomatic,
        cognitive: counter.cognitive,
      });
      return;
    }

    if (LOOP_TYPES.has(node.type)) {
      top().cyclomatic += 1;
      top().cognitive += 1 + nesting;
      for (const key of Object.keys(node)) {
        if (key === "type" || key === "start" || key === "end") continue;
        visit(node[key], key === "body" ? nesting + 1 : nesting, null, false);
      }
      return;
    }

    switch (node.type) {
      case "IfStatement": {
        top().cyclomatic += 1;
        top().cognitive += 1 + (isElseIf ? 0 : nesting);
        visit(node["test"], nesting, null, false);
        visit(node["consequent"], nesting + 1, null, false);
        const alternate = node["alternate"];
        if (isNode(alternate)) {
          if (alternate.type === "IfStatement") {
            // else-if: フラット +1、ネストは深めない
            visit(alternate, nesting, null, true);
          } else {
            top().cognitive += 1; // else 節
            visit(alternate, nesting + 1, null, false);
          }
        }
        return;
      }
      case "ConditionalExpression": {
        top().cyclomatic += 1;
        top().cognitive += 1 + nesting;
        visit(node["test"], nesting, null, false);
        visit(node["consequent"], nesting + 1, null, false);
        visit(node["alternate"], nesting + 1, null, false);
        return;
      }
      case "SwitchStatement": {
        // switch 全体で cognitive +1+nesting（case ごとではない）
        top().cognitive += 1 + nesting;
        visit(node["discriminant"], nesting, null, false);
        visit(node["cases"], nesting + 1, null, false);
        return;
      }
      case "SwitchCase": {
        if (node["test"] !== null) top().cyclomatic += 1;
        visit(node["test"], nesting, null, false);
        visit(node["consequent"], nesting, null, false);
        return;
      }
      case "CatchClause": {
        top().cyclomatic += 1;
        top().cognitive += 1 + nesting;
        visit(node["param"], nesting, null, false);
        visit(node["body"], nesting + 1, null, false);
        return;
      }
      case "LogicalExpression": {
        // cyclomatic は ESLint complexity 相当のため && / || / ?? を数えない。
        // cognitive では演算子の「連なり」1 つにつき +1（Campbell 仕様）。
        const operator = node["operator"];
        const left = node["left"];
        const right = node["right"];
        const sameOpChild = (child: unknown): boolean =>
          isNode(child) &&
          child.type === "LogicalExpression" &&
          child["operator"] === operator;
        top().cognitive += 1;
        // 子が同演算子なら、その子の +1 を打ち消す（連鎖圧縮）
        if (sameOpChild(left)) top().cognitive -= 1;
        if (sameOpChild(right)) top().cognitive -= 1;
        visit(left, nesting, null, false);
        visit(right, nesting, null, false);
        return;
      }
      case "AssignmentExpression": {
        const op = node["operator"];
        if (op === "&&=" || op === "||=" || op === "??=") {
          top().cyclomatic += 1;
          top().cognitive += 1;
        }
        break; // 残りは汎用走査へ
      }
      case "BreakStatement":
      case "ContinueStatement": {
        if (isNode(node["label"])) top().cognitive += 1;
        return;
      }
      case "VariableDeclarator": {
        const id = node["id"];
        const hint =
          isNode(id) && typeof id["name"] === "string"
            ? (id["name"] as string)
            : null;
        visit(node["init"], nesting, hint, false);
        visit(id, nesting, null, false);
        return;
      }
      case "MethodDefinition":
      case "PropertyDefinition":
      case "Property":
      case "ObjectProperty": {
        const key = node["key"];
        const hint =
          isNode(key) && typeof key["name"] === "string"
            ? (key["name"] as string)
            : isNode(key) && typeof key["value"] === "string"
              ? (key["value"] as string)
              : null;
        visit(node["value"], nesting, hint, false);
        return;
      }
      default:
        break;
    }

    // 汎用走査
    for (const key of Object.keys(node)) {
      if (key === "type" || key === "start" || key === "end") continue;
      visit(node[key], nesting, null, false);
    }
  };

  visit(result.program as unknown as AstNode, 0, null, false);

  let cyclomaticTotal = moduleCounter.cyclomatic;
  let cyclomaticMax = 0;
  let cognitiveTotal = moduleCounter.cognitive;
  let cognitiveMax = 0;
  for (const f of functions) {
    cyclomaticTotal += f.cyclomatic;
    cognitiveTotal += f.cognitive;
    if (f.cyclomatic > cyclomaticMax) cyclomaticMax = f.cyclomatic;
    if (f.cognitive > cognitiveMax) cognitiveMax = f.cognitive;
  }
  const { exports, exportStars } = collectExports(result.module);
  return {
    lines: lineCount,
    loc,
    commentLines,
    blankLines,
    cyclomatic: { total: cyclomaticTotal, max: cyclomaticMax },
    cognitive: { total: cognitiveTotal, max: cognitiveMax },
    functions,
    imports: collectImports(result.module),
    importBindings: collectImportBindings(result.module),
    exports,
    exportStars,
    parseErrors: result.errors.length,
  };
}
