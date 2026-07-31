import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { promisify } from "node:util";
import { glob } from "tinyglobby";
import type { WorkspaceInfo } from "../discover/workspace.js";
import { isExcludedPath } from "../git/log.js";
import { analyzeSource, type FileAstMetrics } from "./metrics.js";

const execFileAsync = promisify(execFile);

export interface ScannedFile extends FileAstMetrics {
  /** リポジトリルート相対パス（posix） */
  path: string;
  /** 所属パッケージ名（ワークスペース外なら null） */
  package: string | null;
}

const SCAN_PATTERNS = ["**/*.{ts,tsx,mts,cts}"];
const SCAN_IGNORE = [
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/out/**",
  "**/coverage/**",
  "**/.next/**",
  "**/.turbo/**",
  "**/*.d.ts",
  "**/*.d.mts",
  "**/*.d.cts",
];

/** ファイルを所属パッケージへ割り当てる（最長一致の relDir prefix） */
export function packageOf(
  workspace: WorkspaceInfo,
  relPath: string,
): string | null {
  let best: { name: string; len: number } | null = null;
  for (const pkg of workspace.packages) {
    const prefix = pkg.relDir === "." ? "" : `${pkg.relDir}/`;
    if (relPath.startsWith(prefix) || pkg.relDir === ".") {
      if (best === null || prefix.length > best.len) {
        best = { name: pkg.name, len: prefix.length };
      }
    }
  }
  return best?.name ?? null;
}

const TS_EXTENSION = /\.(ts|tsx|mts|cts)$/;
const DECLARATION = /\.d\.(ts|mts|cts)$/;

/**
 * 解析対象ファイルの列挙。
 * git 管理下なら `git ls-files`（= .gitignore を尊重し、生成物を拾わない）。
 * git がなければ glob にフォールバックする。
 */
async function listTargetFiles(root: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["ls-files", "-z", "--cached", "--", "*.ts", "*.tsx", "*.mts", "*.cts"],
      { cwd: root, maxBuffer: 512 * 1024 * 1024 },
    );
    return stdout
      .split("\0")
      .filter(
        (p) =>
          p !== "" &&
          TS_EXTENSION.test(p) &&
          !DECLARATION.test(p) &&
          !isExcludedPath(p),
      );
  } catch {
    return glob(SCAN_PATTERNS, {
      cwd: root,
      ignore: SCAN_IGNORE,
      absolute: false,
    });
  }
}

/** ワークスペース配下の .ts/.tsx を走査し AST メトリクスを算出する */
export async function scanWorkspaceFiles(
  workspace: WorkspaceInfo,
  onProgress?: (done: number, total: number) => void,
): Promise<ScannedFile[]> {
  const paths = await listTargetFiles(workspace.root);
  paths.sort();

  const results: ScannedFile[] = [];
  let done = 0;
  for (const p of paths) {
    const relPath = p.split(sep).join("/");
    let source: string;
    try {
      source = await readFile(join(workspace.root, p), "utf8");
    } catch {
      // `git ls-files` はインデックス上のパスを返すため、削除済みで未コミットの
      // ファイルや壊れたシンボリックリンクが混ざりうる。解析対象から外すだけでよい。
      done += 1;
      onProgress?.(done, paths.length);
      continue;
    }
    const metrics = analyzeSource(relPath, source);
    results.push({
      ...metrics,
      path: relPath,
      package: packageOf(workspace, relPath),
    });
    done += 1;
    onProgress?.(done, paths.length);
  }
  return results;
}
