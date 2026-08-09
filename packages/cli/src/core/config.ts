import { pathToFileURL } from "node:url";
import { access } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";

/**
 * `dowsing.config.ts` の読み込み（docs/08-cli.md）。
 *
 * 「ゼロコンフィグで動く、設定で深まる」の後半。CLI フラグでも同じことはできるが、
 * **リポジトリごとの閾値はファイルに固定されているべき**で、毎回フラグを渡す運用は
 * 必ずブレる。とくにエージェントが叩く場合、渡し忘れた閾値は黙って既定値に戻り、
 * 「先週と違う答え」が理由なく出る。
 *
 * 優先順位は **CLI フラグ > 設定ファイル > 既定値**。
 * 明示的に指定したものが常に勝つ（設定ファイルの存在で CLI の意味が変わらない）。
 */

const smellThresholdsSchema = z.strictObject({
  cyclomatic: z.number().positive().optional(),
  cognitive: z.number().positive().optional(),
  fileLoc: z.number().positive().optional(),
  arguments: z.number().positive().optional(),
});

const smellWeightsSchema = z.strictObject({
  "complex-method": z.number().nonnegative().optional(),
  "high-cognitive-complexity": z.number().nonnegative().optional(),
  "large-file": z.number().nonnegative().optional(),
  "many-arguments": z.number().nonnegative().optional(),
});

export const dowsingConfigSchema = z.strictObject({
  /** git 履歴の開始。指定するとカレンダーモード（過去時点の評価用） */
  since: z.string().optional(),
  until: z.string().optional(),
  /** 固有時間モード（既定）の窓幅: 直近 N 変更単位（既定 1000） */
  window: z.number().int().positive().optional(),
  complexity: z.enum(["loc", "cyclomatic", "cognitive"]).optional(),
  /** change coupling の閾値（docs/04-metrics.md） */
  coupling: z
    .strictObject({
      minDegree: z.number().min(0).max(1).optional(),
      minShared: z.number().int().positive().optional(),
    })
    .optional(),
  /** 偽 churn の検証対象件数（hotspot 上位 N 件）。true なら 20 件 */
  verifyChurn: z
    .union([z.number().int().nonnegative(), z.boolean()])
    .optional(),
  /** Code Health の閾値・重み。すべて仮説なので上書きしてよい */
  health: z
    .strictObject({
      thresholds: smellThresholdsSchema.optional(),
      weights: smellWeightsSchema.optional(),
      /** リポジトリ自身の分布から閾値を決める（0–1 の百分位） */
      calibrate: z.number().min(0).max(1).optional(),
    })
    .optional(),
  /** `dowsing check` の品質ゲート。指定したものだけが検査される */
  check: z
    .strictObject({
      minFileHealth: z.number().optional(),
      minPackageHealth: z.number().optional(),
      maxHotspotScore: z.number().min(0).max(1).optional(),
      minBusFactor: z.number().int().optional(),
      maxHiddenCoupling: z.number().int().nonnegative().optional(),
    })
    .optional(),
  /**
   * `dowsing diff` の共変更ツイン警告。**既定 off** — 事前登録の有用性研究が
   * 不合格だったため（docs/12 実走記録）、この `coChange` ブロックを書くこと
   * （または `--co-change`）がオプトインになる。
   */
  diff: z
    .strictObject({
      coChange: z
        .strictObject({
          /** 警告する最小 confidence = shared / (変更したファイルのリビジョン数)。既定 0.75 */
          minConfidence: z.number().min(0).max(1).optional(),
          /** 警告する最小共変更コミット数。既定 8 */
          minShared: z.number().int().positive().optional(),
          /** 1 回の diff で出す警告の上限。既定 3（0 で無効化） */
          limit: z.number().int().nonnegative().optional(),
        })
        .optional(),
      /**
       * 意図的に別々に変えるペア。ここに載せた組は二度と警告しない
       * （順不同。警告を 1 回消すたびにノイズが単調に減っていく設計）。
       */
      ignoreCoChangePairs: z
        .array(z.tuple([z.string(), z.string()]))
        .optional(),
    })
    .optional(),
});

export type DowsingConfig = z.infer<typeof dowsingConfigSchema>;

/** 設定ファイルに型を付けるための恒等関数（`dowsing` パッケージから re-export） */
export function defineConfig(config: DowsingConfig): DowsingConfig {
  return config;
}

/** 探索順。TS は Node の type stripping（22.18+ / 24+）でそのまま読める */
const CANDIDATES = [
  "dowsing.config.ts",
  "dowsing.config.mts",
  "dowsing.config.mjs",
  "dowsing.config.js",
] as const;

export interface LoadedConfig {
  config: DowsingConfig;
  /** 読み込んだファイルの絶対パス。見つからなければ null */
  path: string | null;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function importConfig(path: string): Promise<unknown> {
  const module: unknown = await import(pathToFileURL(path).href);
  if (typeof module === "object" && module !== null && "default" in module) {
    return (module as { default: unknown }).default;
  }
  throw new Error(
    `${path} has no default export. Write \`export default defineConfig({ ... })\`.`,
  );
}

/**
 * 設定ファイルを探して読む。
 *
 * 見つからないのは正常（ゼロコンフィグ）。**壊れているのは正常ではない**ので、
 * 読めない・形が違う場合は黙って既定値に落とさず throw する
 * （設定したつもりの閾値が無視されるほうが、落ちるより有害）。
 */
export async function loadConfig(
  rootDir: string,
  explicitPath?: string,
): Promise<LoadedConfig> {
  let path: string | null = null;
  if (explicitPath !== undefined) {
    path = isAbsolute(explicitPath)
      ? explicitPath
      : resolve(rootDir, explicitPath);
    if (!(await exists(path))) {
      throw new Error(`Config file not found: ${path}`);
    }
  } else {
    for (const name of CANDIDATES) {
      const candidate = resolve(rootDir, name);
      if (await exists(candidate)) {
        path = candidate;
        break;
      }
    }
  }
  if (path === null) return { config: {}, path: null };

  let loaded: unknown;
  try {
    loaded = await importConfig(path);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // Node の版が理由なのは TS を読もうとして構文で落ちたときだけ。
    // 依存が見つからない等でこの案内を出すと、原因を取り違えさせる
    const looksLikeStripFailure =
      /\.m?ts$/.test(path) &&
      /Unexpected token|SyntaxError|Unknown file extension/i.test(detail);
    throw new Error(
      `Cannot load config file: ${path}\n  ${detail}` +
        (looksLikeStripFailure
          ? `\n  A TypeScript config file needs Node 22.18 or newer (type stripping).` +
            ` On older Node, use dowsing.config.mjs instead.`
          : ""),
    );
  }

  const parsed = dowsingConfigSchema.safeParse(loaded);
  if (!parsed.success) {
    // 打ち間違えたキーを黙って捨てない。設定したつもりで効いていない状態が一番危ない
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid config file: ${path}\n${issues}`);
  }
  return { config: parsed.data, path };
}
