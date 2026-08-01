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

  it("リテラル値だけの変更は value-only（構造・識別子名は不変）", () => {
    // 2026-08-01 の設計改訂: 以前は changed としていたが、リリース自動化が
    // バージョン文字列を書き換え続ける生成値ファイルが churn 首位を占拠した
    // ため（storybook で実証）、値のみの変更を独立の判定に分けた。
    const a = `export function f(): number {\n  const limit = 10;\n  return limit * 2;\n}\n`;
    const b = `export function f(): number {\n  const limit = 20;\n  return limit * 2;\n}\n`;
    expect(compareStructure("t.ts", a, b)).toBe("value-only");
  });

  it("バージョンバンプ（文字列値の一括書き換え）は value-only", () => {
    const a = `// auto generated file, do not edit\nexport default {\n  '@storybook/addon-a11y': '9.1.0-beta.3',\n  '@storybook/addon-docs': '9.1.0-beta.3',\n  storybook: '9.1.0-beta.3',\n};\n`;
    const b = `// auto generated file, do not edit\nexport default {\n  '@storybook/addon-a11y': '9.1.0',\n  '@storybook/addon-docs': '9.1.0',\n  storybook: '9.1.0',\n};\n`;
    expect(compareStructure("t.ts", a, b)).toBe("value-only");
  });

  it("1 行のバージョン定数の書き換えも value-only", () => {
    expect(
      compareStructure(
        "t.ts",
        `export const version = '9.1.0-beta.3';\n`,
        `export const version = '9.1.0';\n`,
      ),
    ).toBe("value-only");
  });

  it("テンプレートリテラル本文の変更は value-only（以前は本文がハッシュに入らず format-only に誤分類されていた）", () => {
    const a = "export const banner = `dowsing v1` as const;\n";
    const b = "export const banner = `dowsing v2` as const;\n";
    expect(compareStructure("t.ts", a, b)).toBe("value-only");
  });

  it("値の変更にロジック変更が伴えば changed", () => {
    const a = `export function f(): number {\n  const limit = 10;\n  return limit * 2;\n}\n`;
    const b = `export function f(): number {\n  const limit = 20;\n  return limit + 2;\n}\n`;
    expect(compareStructure("t.ts", a, b)).toBe("changed");
  });

  it("値の変更にリネームが伴えば changed（安全側）", () => {
    const a = `export function f(): number {\n  const limit = 10;\n  return limit * 2;\n}\n`;
    const b = `export function f(): number {\n  const cap = 20;\n  return cap * 2;\n}\n`;
    expect(compareStructure("t.ts", a, b)).toBe("changed");
  });

  it("キーの追加を伴うバンプは changed（構造が増える）", () => {
    const a = `export default {\n  a: '1.0.0',\n  b: '1.0.0',\n};\n`;
    const b = `export default {\n  a: '1.0.1',\n  b: '1.0.1',\n  c: '1.0.1',\n};\n`;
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

  it("値を変えても shapeWithoutValues は一致し、リネームでは変わる", () => {
    const a = fingerprintSource("t.ts", base);
    const bumped = fingerprintSource(
      "t.ts",
      base.replace("let total = 0;", "let total = 100;"),
    );
    expect(a.shapeWithoutValues).toBe(bumped.shapeWithoutValues);
    // 値は shape / shapeWithNames には含まれるので、そちらは変わる
    expect(a.shape).not.toBe(bumped.shape);
    expect(a.shapeWithNames).not.toBe(bumped.shapeWithNames);

    const renamed = fingerprintSource("t.ts", base.replace(/total/g, "sum"));
    expect(a.shapeWithoutValues).not.toBe(renamed.shapeWithoutValues);
  });
});
