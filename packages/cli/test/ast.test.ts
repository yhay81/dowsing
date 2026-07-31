import { describe, expect, it } from "vite-plus/test";
import { analyzeSource } from "../src/core/ast/metrics.js";

describe("analyzeSource", () => {
  it("LoC: コメントと空行を除外する", () => {
    const src = [
      "// header comment",
      "export const a = 1;",
      "",
      "/* block",
      "   comment */",
      "export const b = 2; // trailing",
      "",
    ].join("\n");
    const m = analyzeSource("t.ts", src);
    expect(m.lines).toBe(6);
    expect(m.loc).toBe(2); // a と b の行のみ
    expect(m.blankLines).toBe(1);
    expect(m.commentLines).toBe(3);
  });

  it("LoC: サロゲートペアがあってもコメント位置がずれない", () => {
    // oxc の span は UTF-16 コードユニット単位。コードポイント単位で分割すると
    // 絵文字1個につき1つずつ位置がずれ、コメント行を code と数えてしまう。
    const src = [
      'const icon = "🔥🔥🔥";',
      "// この行はコメントだけ",
      "const b = 2;",
      "",
    ].join("\n");
    const m = analyzeSource("t.ts", src);
    expect(m.lines).toBe(3);
    expect(m.loc).toBe(2);
    expect(m.commentLines).toBe(1);
  });

  it("cyclomatic: 決定点 +1（ESLint complexity 相当）", () => {
    const src = `
function f(x: number): number {
  if (x > 0) {            // +1
    for (let i = 0; i < x; i++) {  // +1
      x -= 1;
    }
  } else if (x < -10) {   // +1
    return 0;
  }
  switch (x) {
    case 1:               // +1
      return 1;
    case 2:               // +1
      return 2;
    default:
      break;
  }
  try {
    return x > 5 ? 1 : 0; // +1 (ternary)
  } catch {               // +1
    return -1;
  }
}
`;
    const m = analyzeSource("t.ts", src);
    expect(m.functions).toHaveLength(1);
    expect(m.functions[0]?.cyclomatic).toBe(8); // base 1 + 7
    expect(m.cyclomatic.total).toBe(8);
    expect(m.cyclomatic.max).toBe(8);
  });

  it("cognitive: ネストにペナルティ、論理演算子の連なりは1回", () => {
    const src = `
function g(a: boolean, b: boolean, c: boolean): number {
  if (a) {          // +1 (nesting 0)
    if (b) {        // +2 (nesting 1)
      return 1;
    }
  } else {          // +1 (else)
    while (c) {     // +2 (nesting 1)
      break;
    }
  }
  if (a && b && c) { // +1 (if) +1 (&&連鎖は1回)
    return 2;
  }
  return 0;
}
`;
    const m = analyzeSource("t.ts", src);
    expect(m.functions[0]?.cognitive).toBe(8);
  });

  it("関数境界と名前を検出する", () => {
    const src = `
export function named(): void {}
const arrow = (a: number, b: number): number => a + b;
class C {
  method(): void {
    const inner = () => 1;
    void inner;
  }
}
`;
    const m = analyzeSource("t.ts", src);
    const names = m.functions.map((f) => f.name).sort();
    expect(names).toEqual(["arrow", "inner", "method", "named"]);
    const arrow = m.functions.find((f) => f.name === "arrow");
    expect(arrow?.params).toBe(2);
    expect(arrow?.startLine).toBe(3);
  });

  it("ネストした関数の複雑度は各関数に帰属し、合計はファイル値になる", () => {
    const src = `
function outer(x: number): number {
  const helper = (y: number): number => (y > 0 ? y : -y); // ternary → helper に帰属
  if (x > 0) return helper(x); // if → outer に帰属
  return 0;
}
`;
    const m = analyzeSource("t.ts", src);
    const outer = m.functions.find((f) => f.name === "outer");
    const helper = m.functions.find((f) => f.name === "helper");
    expect(outer?.cyclomatic).toBe(2); // base + if
    expect(helper?.cyclomatic).toBe(2); // base + ternary
    expect(m.cyclomatic.total).toBe(4);
  });
});
