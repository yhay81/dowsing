import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** 指定リビジョンでのファイル内容を取得する。存在しなければ null */
export async function showFileAtRevision(
  root: string,
  revision: string,
  path: string,
): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["show", `${revision}:${path}`],
      { cwd: root, maxBuffer: 64 * 1024 * 1024 },
    );
    return stdout;
  } catch {
    // 追加前・削除後・リネーム前など、そのリビジョンに存在しない場合
    return null;
  }
}

/** ファイルを変更したコミットを新しい順に列挙する（リネーム追跡込み） */
export async function listRevisionsForFile(
  root: string,
  path: string,
  options: { since?: string; limit?: number } = {},
): Promise<string[]> {
  const args = ["log", "--format=%H", "--follow"];
  if (options.since !== undefined) args.push(`--since=${options.since}`);
  if (options.limit !== undefined) args.push(`-n${String(options.limit)}`);
  args.push("--", path);
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd: root,
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout.split("\n").filter((line) => line !== "");
  } catch {
    return [];
  }
}
