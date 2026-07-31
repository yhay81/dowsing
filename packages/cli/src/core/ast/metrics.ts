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
  parseErrors: number;
}

interface ModuleRecord {
  staticImports?: {
    moduleRequest?: { value?: string };
    entries?: { isType?: boolean }[];
  }[];
  staticExports?: {
    entries?: { moduleRequest?: { value?: string }; isType?: boolean }[];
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
  return {
    lines: lineCount,
    loc,
    commentLines,
    blankLines,
    cyclomatic: { total: cyclomaticTotal, max: cyclomaticMax },
    cognitive: { total: cognitiveTotal, max: cognitiveMax },
    functions,
    imports: collectImports(result.module),
    parseErrors: result.errors.length,
  };
}
