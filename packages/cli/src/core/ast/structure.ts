import { parseSync } from "oxc-parser";

/**
 * 構造フィンガープリント（docs/00-vision.md 賭け 1「偽 churn の除外」）。
 *
 * git の行 diff は「意味が変わったか」を判定できない。識別子のリネーム、
 * import の並べ替え、フォーマット変更は行 diff 上は巨大な変更に見えるが、
 * コードの構造は変わっていない。こうした変更が churn を膨らませ、
 * hotspot ランキングを歪める（CodeScene も認める弱点）。
 *
 * ここでは AST を複数の正規化でハッシュ化する。2 リビジョンでハッシュが
 * 一致すれば、その変更はリネーム / フォーマット / リテラル値バンプのみ
 * だったと判定できる。値バンプ（バージョン文字列の書き換え等）は
 * リリース自動化が生成値ファイルを永久に書き換え続けるパターンで、
 * churn を実工数と無関係に膨らませる（storybook の versions.ts で実証。
 * docs/11-validation-methodology.md addendum「Known contaminant」）。
 *
 * 型情報は不要（oxc の構文解析だけで完結する）。
 */

export interface StructureFingerprint {
  /** 識別子名を除いた構造のハッシュ（リテラル値・演算子は含む） */
  shape: string;
  /** 構造に加えて識別子名・リテラル値も含めたハッシュ（並べ替えのみの検出用） */
  shapeWithNames: string;
  /**
   * 構造 + 識別子名のハッシュ。リテラル値（文字列・数値・テンプレート本文
   * 等）だけを除外する。2 リビジョンでこれが一致し shapeWithNames が違えば、
   * その変更は「リテラル値の書き換えのみ」= バージョンバンプ等の
   * 生成値ファイルの永久書き換え（docs/04-metrics.md §C-2）。
   */
  shapeWithoutValues: string;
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
 * 構造ハッシュ（shape）から除外するのは「識別子の名前」だけ。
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
 * リテラル値を運ぶノード。これらの value/raw/bigint フィールドだけを
 * shapeWithoutValues から除外する（構造・識別子名・演算子は残す）。
 * oxc の ESTree 出力では文字列・数値・真偽値・null・bigint・正規表現が
 * すべて Literal に載る。JSXText はテキストノード。
 */
const VALUE_NODES = new Set(["Literal", "JSXText"]);
const VALUE_KEYS = new Set(["value", "raw", "bigint"]);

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
 * AST を決定的に走査して 3 種類のハッシュを作る。
 * - shape: 識別子名を除いた構造（リテラル値・演算子は含む）
 * - shapeWithNames: 構造 + 識別子名 + リテラル値（並べ替えのみを検出するため）
 * - shapeWithoutValues: 構造 + 識別子名（リテラル値のみ除外。値バンプ検出用）
 */
export function fingerprintSource(
  filePath: string,
  source: string,
): StructureFingerprint {
  const result = parseSync(filePath, source);
  const shape = new Hasher();
  const withNames = new Hasher();
  const withoutValues = new Hasher();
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
    withoutValues.update(node.type);

    const isIdentifier = IDENTIFIER_NODES.has(node.type);
    const isValueNode = VALUE_NODES.has(node.type);

    // TemplateElement のテキストは value: {raw, cooked} という type を持たない
    // プレーンオブジェクトに入っており、汎用走査では見えない。明示的に
    // 拾わないと「テンプレート本文だけの変更」が format-only に誤分類される。
    // リテラル値なので shape / shapeWithNames に含め、shapeWithoutValues からは外す。
    if (node.type === "TemplateElement") {
      const raw = (node.value as { raw?: unknown } | undefined)?.raw;
      if (typeof raw === "string") {
        const encoded = `raw=${raw}`;
        shape.update(encoded);
        withNames.update(encoded);
      }
    }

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
        // リテラル値ノードの value/raw/bigint だけ値なしハッシュから外す
        // （値バンプ検出のため）。識別子名はここでは含める。
        if (!(isValueNode && VALUE_KEYS.has(key))) {
          withoutValues.update(encoded);
        }
        continue;
      }
      if (isNode(child) || Array.isArray(child)) {
        shape.update(`<${key}`);
        withNames.update(`<${key}`);
        withoutValues.update(`<${key}`);
        visit(child);
        shape.update(">");
        withNames.update(">");
        withoutValues.update(">");
      }
    }
  };

  visit(result.program as unknown as AstNode);
  return {
    shape: shape.digest(),
    shapeWithNames: withNames.digest(),
    shapeWithoutValues: withoutValues.digest(),
    nodeCount,
    parseFailed: result.errors.length > 0,
  };
}

export type StructuralVerdict =
  | "changed"
  | "rename-only"
  | "format-only"
  | "value-only"
  | "identical"
  | "unknown";

/**
 * 2 リビジョンの内容から、その変更が構造を変えたかを判定する。
 * - identical: 内容が 1 バイトも変わっていない（ファイル移動・モード変更）
 * - format-only: テキストは違うが AST は名前・値まで完全一致（空白・コメント・セミコロン）
 * - value-only: 構造も識別子名も同一で、リテラル値だけが書き換わった
 *   （バージョンバンプ・生成値ファイルの再生成。docs/04-metrics.md §C-2）
 * - rename-only: 構造は同一だが識別子名が変わった（リネーム）
 * - changed: 構造が変わった変更
 * - unknown: パース不能・情報不足で判定できない（安全側で実変更として扱う）
 *
 * リネームと値バンプが同時に起きた変更はどのハッシュにも一致せず changed に
 * 落ちる（安全側）。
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
    // AST が名前・値まで一致 = 空白・コメント・セミコロンの違いだけ
    return "format-only";
  }
  if (
    a.shapeWithoutValues === b.shapeWithoutValues &&
    a.nodeCount === b.nodeCount
  ) {
    // 構造も名前も同じで値だけ違う = 値バンプ
    return "value-only";
  }
  if (a.shape === b.shape && a.nodeCount === b.nodeCount) {
    // 構造は同じで名前だけ違う = リネーム
    return "rename-only";
  }
  return "changed";
}
