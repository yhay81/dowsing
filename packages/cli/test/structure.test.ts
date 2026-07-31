import { describe, expect, it } from "vite-plus/test";
import {
  compareStructure,
  fingerprintSource,
} from "../src/core/ast/structure.js";

const base = `
export function calculateTotal(items: Item[]): number {
  let total = 0;
  for (const item of items) {
    if (item.price > 0) {
      total += item.price * item.quantity;
    }
  }
  return total;
}
`;

describe("compareStructure", () => {
  it("空白・コメントのみの差は format-only", () => {
    const formatted = base
      .replace(/ {2}/g, "    ")
      .replace("let total = 0;", "let total = 0; // 合計");
    expect(compareStructure("t.ts", base, formatted)).toBe("format-only");
  });

  it("内容が完全に同一なら identical（ファイル移動）", () => {
    expect(compareStructure("t.ts", base, base)).toBe("identical");
  });

  it("識別子のリネームのみは rename-only（構造は不変）", () => {
    const renamed = base
      .replace(/calculateTotal/g, "computeSum")
      .replace(/total/g, "sum")
      .replace(/items/g, "entries")
      .replace(/item\b/g, "entry");
    expect(compareStructure("t.ts", base, renamed)).toBe("rename-only");
  });

  it("import の並べ替えは changed（モジュール指定子は構造に含める）", () => {
    const a = `import { alpha } from "./alpha";\nimport { beta } from "./beta";\nexport const x = alpha(1) + beta(2);\n`;
    const b = `import { beta } from "./beta";\nimport { alpha } from "./alpha";\nexport const x = alpha(1) + beta(2);\n`;
    // モジュール指定子は「どこに依存するか」という意味を持つため、
    // 順序変更も構造差として扱う。偽陰性（実変更の見逃し）を避ける保守的な設計。
    expect(compareStructure("t.ts", a, b)).toBe("changed");
  });

  it("リテラル値の変更は changed（構造に含める）", () => {
    const a = `export function f(): number {\n  const limit = 10;\n  return limit * 2;\n}\n`;
    const b = `export function f(): number {\n  const limit = 20;\n  return limit * 2;\n}\n`;
    expect(compareStructure("t.ts", a, b)).toBe("changed");
  });

  it("演算子の変更は changed", () => {
    const changed = base.replace("total += item.price", "total -= item.price");
    expect(compareStructure("t.ts", base, changed)).toBe("changed");
  });

  it("ロジックが変われば changed", () => {
    const changed = base.replace("item.price > 0", "item.price >= 0");
    expect(compareStructure("t.ts", base, changed)).toBe("changed");
  });

  it("行の追加は changed", () => {
    const added = base.replace(
      "return total;",
      "console.log(total);\n  return total;",
    );
    expect(compareStructure("t.ts", base, added)).toBe("changed");
  });

  it("パースできない内容は unknown（安全側）", () => {
    expect(compareStructure("t.ts", base, "function ( { unclosed")).toBe(
      "unknown",
    );
  });

  it("極小ファイルは判定しない（偶然一致を避ける）", () => {
    expect(compareStructure("t.ts", "a;", "b;")).toBe("unknown");
  });
});

describe("fingerprintSource", () => {
  it("識別子を変えても shape は一致し、shapeWithNames は変わる", () => {
    const a = fingerprintSource("t.ts", base);
    const b = fingerprintSource(
      "t.ts",
      base.replace(/calculateTotal/g, "computeSum"),
    );
    expect(a.shape).toBe(b.shape);
    expect(a.shapeWithNames).not.toBe(b.shapeWithNames);
  });

  it("構造が変われば shape も変わる", () => {
    const a = fingerprintSource("t.ts", base);
    const b = fingerprintSource(
      "t.ts",
      base.replace(
        "if (item.price > 0) {",
        "if (item.price > 0 && item.quantity > 0) {",
      ),
    );
    expect(a.shape).not.toBe(b.shape);
  });
});
