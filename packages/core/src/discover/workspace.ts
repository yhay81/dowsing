import { readFile, access } from "node:fs/promises";
import { join, resolve, relative, sep } from "node:path";
import { glob } from "tinyglobby";
import { parse as parseYaml } from "yaml";

/** どの仕組みでワークスペースが定義されているか */
export type WorkspaceManager =
  | "pnpm"
  | "bun"
  | "npm-or-yarn"
  | "single-package";

export interface WorkspaceTools {
  turborepo: boolean;
  nx: boolean;
  /** Vite+（vp run のタスクランナー） */
  vitePlus: boolean;
}

export interface WorkspacePackage {
  /** package.json の name（無名なら相対パスで代替） */
  name: string;
  /** リポジトリルートからの相対パス（posix 区切り） */
  relDir: string;
  /** 絶対パス */
  dir: string;
  version: string | null;
  private: boolean;
  hasTsconfig: boolean;
}

export interface WorkspaceInfo {
  root: string;
  manager: WorkspaceManager;
  tools: WorkspaceTools;
  packages: WorkspacePackage[];
}

interface PackageJsonShape {
  name?: string;
  version?: string;
  private?: boolean;
  packageManager?: string;
  /** bun は catalog も同居させるのでオブジェクト形式を取りうる */
  workspaces?: string[] | { packages?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/**
 * bun を使っているかを判定する。
 * bun も npm/yarn と同じ package.json#workspaces を使うので、区別できるのは
 * ロックファイル・bunfig.toml・packageManager フィールドだけ。
 *
 * **証拠の強さの順に見る**。`packageManager` は「このリポジトリはこれで管理する」
 * という明示の宣言なので、他のマーカーより常に優先する。ここを取り違えると
 * 実測で storybookjs/storybook を bun と誤判定した — `packageManager: yarn@4.10.3`
 * を宣言しつつ、別用途で `bunfig.toml` を置いているリポジトリだった。
 * bunfig.toml は bun をタスクランナーやテスト実行に使うだけでも置かれるので、
 * 単独では「bun でインストールしている」証拠にならない。
 */
async function usesBun(
  root: string,
  pkg: PackageJsonShape | null,
): Promise<boolean> {
  const declared = pkg?.packageManager;
  if (declared !== undefined && declared !== "") {
    return declared.startsWith("bun@");
  }
  // ロックファイルは実際にインストールした痕跡なので次に強い
  for (const marker of ["bun.lock", "bun.lockb"]) {
    if (await exists(join(root, marker))) return true;
  }
  // 他に手掛かりが無いときの最後の拠り所
  return exists(join(root, "bunfig.toml"));
}

/** pnpm-workspace.yaml / package.json#workspaces から glob パターンを取り出す */
async function workspaceGlobs(
  root: string,
): Promise<{ manager: WorkspaceManager; globs: string[] }> {
  const pnpmWorkspacePath = join(root, "pnpm-workspace.yaml");
  if (await exists(pnpmWorkspacePath)) {
    const doc = parseYaml(await readFile(pnpmWorkspacePath, "utf8")) as {
      packages?: string[];
    } | null;
    return { manager: "pnpm", globs: doc?.packages ?? [] };
  }

  const pkg = await readJson<PackageJsonShape>(join(root, "package.json"));
  if (pkg?.workspaces) {
    const globs = Array.isArray(pkg.workspaces)
      ? pkg.workspaces
      : (pkg.workspaces.packages ?? []);
    const manager = (await usesBun(root, pkg)) ? "bun" : "npm-or-yarn";
    return { manager, globs };
  }

  return { manager: "single-package", globs: [] };
}

async function loadPackage(
  root: string,
  dir: string,
): Promise<WorkspacePackage | null> {
  const pkg = await readJson<PackageJsonShape>(join(dir, "package.json"));
  if (pkg === null) return null;
  const relDir = relative(root, dir).split(sep).join("/") || ".";
  return {
    name: pkg.name ?? relDir,
    relDir,
    dir,
    version: pkg.version ?? null,
    private: pkg.private ?? false,
    hasTsconfig: await exists(join(dir, "tsconfig.json")),
  };
}

/**
 * ワークスペースを発見する。
 * pnpm-workspace.yaml → package.json#workspaces → 単一パッケージ の順で判定。
 */
export async function discoverWorkspace(
  rootDir: string,
): Promise<WorkspaceInfo> {
  const root = resolve(rootDir);
  const { manager, globs } = await workspaceGlobs(root);

  // Vite+ は設定ファイル名が vite.config.ts で Vite 単体と区別がつかないので、
  // 依存に vite-plus があるかで判定する
  const rootPkg = await readJson<PackageJsonShape>(join(root, "package.json"));
  const tools: WorkspaceTools = {
    turborepo: await exists(join(root, "turbo.json")),
    nx: await exists(join(root, "nx.json")),
    vitePlus:
      rootPkg?.devDependencies?.["vite-plus"] !== undefined ||
      rootPkg?.dependencies?.["vite-plus"] !== undefined,
  };

  const packages: WorkspacePackage[] = [];

  if (manager === "single-package") {
    const only = await loadPackage(root, root);
    if (only !== null) packages.push(only);
    return { root, manager, tools, packages };
  }

  const positive = globs.filter((g) => !g.startsWith("!"));
  const negative = globs
    .filter((g) => g.startsWith("!"))
    .map((g) => g.slice(1));
  const manifestPaths = await glob(
    positive.map((g) => `${g.replace(/\/$/, "")}/package.json`),
    {
      cwd: root,
      ignore: ["**/node_modules/**", ...negative.map((g) => `${g}/**`)],
      absolute: true,
    },
  );

  for (const manifestPath of manifestPaths) {
    const entry = await loadPackage(root, resolve(manifestPath, ".."));
    if (entry !== null) packages.push(entry);
  }

  packages.sort((a, b) => a.relDir.localeCompare(b.relDir));
  return { root, manager, tools, packages };
}
