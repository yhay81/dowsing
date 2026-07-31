import { parseSync } from "oxc-parser";

/**
 * 構造フィンガープリント（docs/00-vision.md 賭け 1「偽 churn の除外」）。
 *
 * git の行 diff は「意味が変わったか」を判定できない。識別子のリネーム、
 * import の並べ替え、フォーマット変更は行 diff 上は巨大な変更に見えるが、
 * コードの構造は変わっていない。こうした変更が churn を膨らませ、
 * hotspot ランキングを歪める（CodeScene も認める弱点）。
 *
 * ここでは AST を「識別子名を除いた構造」に正規化してハッシュ化する。
 * 2 リビジョンでハッシュが一致すれば、その変更は
 * リネーム / フォーマット / import 並べ替えのみだったと判定できる。
 *
 * 型情報は不要（oxc の構文解析だけで完結する）。
 */

export interface StructureFingerprint {
  /** 識別子名・リテラル値を除いた構造のハッシュ */
  shape: string;
  /** 構造に加えて識別子名も含めたハッシュ（並べ替えのみの検出用） */
  shapeWithNames: string;
  /** 走査したノード数（極端に小さいファイルの誤判定を避けるため） */
  nodeCount: number;
  parseFailed: boolean;
}

interface AstNode {
  type: string;
  [key: string]: unknown;
}

function isNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

/**
 * 構造ハッシュから除外するのは「識別子の名前」だけ。
 * 演算子（`>` と `>=`）やリテラル値（`0` と `1`）は意味を変えるので構造に含める。
 */
const IDENTIFIER_NODES = new Set([
  "Identifier",
  "JSXIdentifier",
  "PrivateIdentifier",
  "TSTypeParameter",
  "BindingIdentifier",
  "IdentifierName",
  "IdentifierReference",
  "LabelIdentifier",
]);

/**
 * FNV-1a（32bit）。暗号強度は不要で、速度と衝突耐性のバランスを取る。
 * 文字列連結を避けるため逐次的に更新する。
 */
class Hasher {
  private hash = 0x811c9dc5;

  update(text: string): void {
    for (let i = 0; i < text.length; i += 1) {
      this.hash ^= text.charCodeAt(i);
      this.hash = Math.imul(this.hash, 0x01000193);
    }
  }

  digest(): string {
    return (this.hash >>> 0).toString(16);
  }
}

/**
 * AST を決定的に走査して 2 種類のハッシュを作る。
 * - shape: ノード種別の構造のみ（識別子・リテラルを無視）
 * - shapeWithNames: 構造 + 識別子名（並べ替えのみを検出するため）
 */
export function fingerprintSource(
  filePath: string,
  source: string,
): StructureFingerprint {
  const result = parseSync(filePath, source);
  const shape = new Hasher();
  const withNames = new Hasher();
  let nodeCount = 0;

  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!isNode(value)) return;
    const node = value;
    nodeCount += 1;
    shape.update(node.type);
    withNames.update(node.type);

    const isIdentifier = IDENTIFIER_NODES.has(node.type);

    // 子ノードはキー順を固定して走査（オブジェクトのキー順に依存しない）
    const keys = Object.keys(node)
      .filter((k) => k !== "type" && k !== "start" && k !== "end")
      .sort();
    for (const key of keys) {
      const child = node[key];
      if (
        typeof child === "string" ||
        typeof child === "number" ||
        typeof child === "boolean"
      ) {
        const encoded = `${key}=${String(child)}`;
        withNames.update(encoded);
        // 識別子ノードの name だけ構造ハッシュから外す（リネーム検出のため）。
        // 演算子・リテラル値・修飾子は意味を持つので構造に含める。
        if (!(isIdentifier && (key === "name" || key === "value"))) {
          shape.update(encoded);
        }
        continue;
      }
      if (isNode(child) || Array.isArray(child)) {
        shape.update(`<${key}`);
        withNames.update(`<${key}`);
        visit(child);
        shape.update(">");
        withNames.update(">");
      }
    }
  };

  visit(result.program as unknown as AstNode);
  return {
    shape: shape.digest(),
    shapeWithNames: withNames.digest(),
    nodeCount,
    parseFailed: result.errors.length > 0,
  };
}

export type StructuralVerdict =
  | "changed"
  | "rename-only"
  | "format-only"
  | "identical"
  | "unknown";

/**
 * 2 リビジョンの内容から、その変更が意味を持つかを判定する。
 * - identical: 内容が 1 バイトも変わっていない（ファイル移動・モード変更）
 * - format-only: テキストは違うが AST は名前まで完全一致（空白・コメント・セミコロン）
 * - rename-only: 構造は同一だが識別子名が変わった（リネーム）
 * - changed: 意味のある変更
 * - unknown: パース不能・情報不足で判定できない（安全側で実変更として扱う）
 */
export function compareStructure(
  filePath: string,
  before: string,
  after: string,
): StructuralVerdict {
  // ファイル移動など、内容がまったく変わっていないケース
  if (before === after) return "identical";
  const a = fingerprintSource(filePath, before);
  const b = fingerprintSource(filePath, after);
  if (a.parseFailed || b.parseFailed) return "unknown";
  // ノード数が極端に少ないファイルは偶然一致しやすいので判定しない
  if (a.nodeCount < 5 || b.nodeCount < 5) return "unknown";

  if (a.shapeWithNames === b.shapeWithNames) {
    // AST が名前まで一致 = 空白・コメント・セミコロンの違いだけ
    return "format-only";
  }
  if (a.shape === b.shape && a.nodeCount === b.nodeCount) {
    // 構造は同じで名前だけ違う = リネーム
    return "rename-only";
  }
  return "changed";
}
