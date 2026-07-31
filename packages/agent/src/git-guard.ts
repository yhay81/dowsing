import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * 閉ループの安全弁。
 * エージェントにファイルを書き換えさせる前に、失われて困る変更がないことを確認し、
 * 作業を専用ブランチに隔離する。ユーザーの作業ツリーを壊さないための最低限の保証。
 */

export interface WorkingTreeState {
  clean: boolean;
  currentBranch: string;
  /** 未コミットの変更があるファイル */
  dirtyFiles: string[];
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    maxBuffer: 32 * 1024 * 1024,
  });
  return stdout;
}

export async function inspectWorkingTree(
  rootDir: string,
): Promise<WorkingTreeState> {
  const status = await git(rootDir, ["status", "--porcelain"]);
  const dirtyFiles = status
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => line.slice(3));
  let currentBranch = "";
  try {
    currentBranch = (
      await git(rootDir, ["rev-parse", "--abbrev-ref", "HEAD"])
    ).trim();
  } catch {
    currentBranch = "(unknown)";
  }
  return { clean: dirtyFiles.length === 0, currentBranch, dirtyFiles };
}

/** 作業用ブランチを作って切り替える */
export async function createWorkBranch(
  rootDir: string,
  branchName: string,
): Promise<void> {
  await git(rootDir, ["checkout", "-b", branchName]);
}

export async function currentHead(rootDir: string): Promise<string> {
  return (await git(rootDir, ["rev-parse", "HEAD"])).trim();
}

export interface DiffStat {
  filesChanged: number;
  insertions: number;
  deletions: number;
  files: string[];
}

/** 作業ツリーの変更量を測る（diff 上限のチェックに使う） */
export async function diffStat(rootDir: string): Promise<DiffStat> {
  const numstat = await git(rootDir, ["diff", "--numstat", "HEAD"]);
  let insertions = 0;
  let deletions = 0;
  const files: string[] = [];
  for (const line of numstat.split("\n")) {
    if (line.trim() === "") continue;
    const [added, removed, path] = line.split("\t");
    insertions += Number(added) || 0;
    deletions += Number(removed) || 0;
    if (path !== undefined) files.push(path);
  }
  return {
    filesChanged: files.length,
    insertions,
    deletions,
    files,
  };
}

/** 変更をすべて破棄して元の状態に戻す */
export async function revertAll(rootDir: string): Promise<void> {
  await git(rootDir, ["checkout", "--", "."]);
  await git(rootDir, ["clean", "-fd"]);
}

/** ブランチを削除して元のブランチへ戻る */
export async function abandonBranch(
  rootDir: string,
  originalBranch: string,
  workBranch: string,
): Promise<void> {
  await revertAll(rootDir);
  await git(rootDir, ["checkout", originalBranch]);
  await git(rootDir, ["branch", "-D", workBranch]);
}
