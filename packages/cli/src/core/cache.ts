import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildReport, type BuildReportOptions } from "./report.js";
import { ensureOutputDir, OUTPUT_DIR } from "./output.js";
import {
  SCHEMA_VERSION,
  dowsingReportSchema,
  type DowsingReport,
} from "./model/schema.js";

const execFileAsync = promisify(execFile);

/**
 * 解析結果のディスクキャッシュ。
 *
 * 解析は git 履歴の全走査 + 全ファイルの AST 解析なので、リポジトリが大きいほど
 * 1 回が重い。一方で**同じコミット・同じ作業ツリー・同じ設定なら結果は必ず同じ**
 * （buildReport は決定的）。ならば結果を残して再利用できる。
 *
 * エージェントは 1 つの会話で `hotspots` → `coupling` → `why` と続けて叩くため、
 * 2 回目以降が即答になるかどうかが体験を決める。
 *
 * キャッシュキーは「結果を変えうる入力すべて」から作る:
 * スキーマ版・ツール版・解析オプション・HEAD・作業ツリーの汚れ具合。
 * 判断に迷う場合は**常にミス側**に倒す（古い結果を返すより測り直すほうが安い）。
 */

/** 同一リポジトリで保持するキャッシュエントリ数（設定違い・ブランチ違いの並存を許す） */
const MAX_ENTRIES = 8;

/** dowsing 自身が書き出す場所。解析対象ではないので指紋から除く */
const DOWSING_OUTPUT = /^\.dowsing(\/|$)/;

export interface ReportCacheOptions {
  /** キャッシュを読みも書きもしない */
  noCache?: boolean;
  /** 既存キャッシュを無視して再解析し、結果で上書きする */
  refresh?: boolean;
  /** キャッシュディレクトリ（既定: <root>/.dowsing/cache） */
  dir?: string;
  /** キャッシュを使ったことを呼び出し側へ伝える（正直さ: 黙って古い数字を出さない） */
  onHit?: (info: CacheHit) => void;
}

export interface CacheHit {
  key: string;
  path: string;
  /** キャッシュされた解析が実行された時刻（ISO8601） */
  generatedAt: string;
}

/** 単一のコマンド実行（git がなければ null を返す） */
async function git(rootDir: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd: rootDir,
      timeout: 15_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout;
  } catch {
    return null;
  }
}

/**
 * リポジトリの現在状態の指紋。
 *
 * HEAD だけでは足りない。未コミットの編集は AST メトリクスを変えるので、
 * 汚れているファイルはサイズと mtime まで見る（同じファイルを編集し続けても
 * `git status` の出力は変わらないため）。
 * git が使えない環境では null を返し、その場合はキャッシュしない。
 */
async function repoFingerprint(rootDir: string): Promise<string | null> {
  const head = await git(rootDir, ["rev-parse", "HEAD"]);
  if (head === null) return null;

  const parts = [head.trim()];
  const status = await git(rootDir, ["status", "--porcelain"]);
  if (status !== null) {
    for (const line of status.split("\n")) {
      if (line.trim() === "") continue;
      // "XY path" / "R  old -> new"。引用符付きパスは stat できないが、
      // 行そのものは指紋に入っているので取りこぼしにはならない。
      const rel = line.slice(3).split(" -> ").at(-1);
      // dowsing 自身の出力（.dowsing/）は指紋に入れない。
      // .gitignore していないリポジトリでは、キャッシュを書いた行為そのものが
      // 次回のキーを変えてしまい、キャッシュが永久にヒットしなくなる。
      if (rel !== undefined && DOWSING_OUTPUT.test(rel)) continue;
      parts.push(line);
      if (rel === undefined || rel.startsWith('"')) continue;
      try {
        const s = await stat(join(rootDir, rel));
        parts.push(`${rel}:${String(s.size)}:${String(s.mtimeMs)}`);
      } catch {
        // 削除済みなど。status の行だけで十分。
      }
    }
  }
  return parts.join("\n");
}

/** 結果を変えうるオプションだけを取り出す（log や now は結果に影響しない） */
function cacheableOptions(options: BuildReportOptions): unknown {
  return {
    since: options.since ?? null,
    until: options.until ?? null,
    maxCommits: options.maxCommits ?? null,
    complexity: options.complexity ?? null,
    skipGit: options.skipGit ?? false,
    coupling: options.coupling ?? null,
    verifyChurnTop: options.verifyChurnTop ?? 0,
    health: options.health ?? null,
    toolVersion: options.toolVersion ?? null,
  };
}

export async function computeCacheKey(
  rootDir: string,
  options: BuildReportOptions,
): Promise<string | null> {
  const fingerprint = await repoFingerprint(rootDir);
  if (fingerprint === null) return null;
  const payload = JSON.stringify({
    schemaVersion: SCHEMA_VERSION,
    options: cacheableOptions(options),
    repo: fingerprint,
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 32);
}

function cacheDirOf(rootDir: string, cache: ReportCacheOptions): string {
  return cache.dir ?? join(rootDir, OUTPUT_DIR, "cache");
}

/** 古いエントリを落とす。失敗しても解析そのものは続行する */
async function prune(dir: string): Promise<void> {
  try {
    const names = (await readdir(dir)).filter((n) => n.endsWith(".json"));
    if (names.length <= MAX_ENTRIES) return;
    const withTime = await Promise.all(
      names.map(async (name) => ({
        name,
        mtime: (await stat(join(dir, name))).mtimeMs,
      })),
    );
    withTime.sort((a, b) => b.mtime - a.mtime);
    await Promise.all(
      withTime.slice(MAX_ENTRIES).map((e) => rm(join(dir, e.name))),
    );
  } catch {
    // キャッシュの掃除は best-effort
  }
}

/**
 * キャッシュがあれば再利用し、なければ解析して残す。
 *
 * キャッシュの読み書きに失敗しても**必ず解析結果を返す**。
 * キャッシュは速度のための仕組みであって、正しさの前提にしてはいけない。
 */
export async function buildReportCached(
  rootDir: string,
  options: BuildReportOptions = {},
  cache: ReportCacheOptions = {},
): Promise<DowsingReport> {
  if (cache.noCache === true) return buildReport(rootDir, options);

  const key = await computeCacheKey(rootDir, options);
  if (key === null) return buildReport(rootDir, options);

  const dir = cacheDirOf(rootDir, cache);
  const path = join(dir, `${key}.json`);

  if (cache.refresh !== true) {
    try {
      const raw = await readFile(path, "utf8");
      const parsed = dowsingReportSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        cache.onHit?.({
          key,
          path,
          generatedAt: parsed.data.meta.generatedAt,
        });
        return parsed.data;
      }
      // スキーマが変わった等。捨てて測り直す。
    } catch {
      // ミス。通常経路。
    }
  }

  const report = await buildReport(rootDir, options);
  try {
    await ensureOutputDir(dir);
    // 同時実行で壊れた JSON を読ませないよう、書いてから rename する
    const tmp = `${path}.${String(process.pid)}.tmp`;
    await writeFile(tmp, `${JSON.stringify(report)}\n`);
    await rename(tmp, path);
    await prune(dir);
  } catch {
    // 書けなくても解析結果は返す（読み取り専用 FS など）
  }
  return report;
}
