import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * 検証はエージェント任せにせず dowse 側で直接実行する。
 * 「直った」という自己申告ではなく、型チェックとテストの実行結果を根拠にする
 * （docs/05-architecture.md「検証: エージェント任せにせず、報告の正直さを担保」）。
 */

export interface CommandResult {
  command: string;
  ok: boolean;
  /** コマンドが存在しない等で実行自体ができなかった */
  skipped: boolean;
  exitCode: number | null;
  output: string;
  durationMs: number;
}

export interface VerificationResult {
  typecheck: CommandResult | null;
  tests: CommandResult | null;
  /** すべての実行できた検証が成功したか */
  passed: boolean;
}

interface PackageManifest {
  scripts?: Record<string, string>;
}

async function readScripts(rootDir: string): Promise<Record<string, string>> {
  try {
    const manifest = JSON.parse(
      await readFile(join(rootDir, "package.json"), "utf8"),
    ) as PackageManifest;
    return manifest.scripts ?? {};
  } catch {
    return {};
  }
}

async function runCommand(
  rootDir: string,
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<CommandResult> {
  const started = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd: rootDir,
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
    });
    return {
      command: `${command} ${args.join(" ")}`,
      ok: true,
      skipped: false,
      exitCode: 0,
      output: `${stdout}${stderr}`.slice(-4000),
      durationMs: Date.now() - started,
    };
  } catch (error) {
    const e = error as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
    };
    return {
      command: `${command} ${args.join(" ")}`,
      ok: false,
      skipped: false,
      exitCode: typeof e.code === "number" ? e.code : null,
      output: `${e.stdout ?? ""}${e.stderr ?? ""}`.slice(-4000),
      durationMs: Date.now() - started,
    };
  }
}

export interface VerifyOptions {
  rootDir: string;
  /** 明示指定されたコマンド（未指定なら package.json から推測） */
  typecheckCommand?: string;
  testCommand?: string;
  timeoutMs?: number;
  log?: (line: string) => void;
}

/** package.json の scripts から検証コマンドを推測する */
export function inferVerificationCommands(scripts: Record<string, string>): {
  typecheck: string | null;
  test: string | null;
} {
  const typecheckKey = ["typecheck", "type-check", "tsc", "check-types"].find(
    (k) => scripts[k] !== undefined,
  );
  const testKey = ["test", "test:unit", "vitest"].find(
    (k) => scripts[k] !== undefined,
  );
  return {
    typecheck: typecheckKey ?? null,
    test: testKey ?? null,
  };
}

/** 型チェックとテストを実行して結果を返す */
export async function verifyWorkspace(
  options: VerifyOptions,
): Promise<VerificationResult> {
  const log = options.log ?? ((): void => {});
  const timeoutMs = options.timeoutMs ?? 900_000;
  const scripts = await readScripts(options.rootDir);
  const inferred = inferVerificationCommands(scripts);

  const typecheckScript = options.typecheckCommand ?? inferred.typecheck;
  const testScript = options.testCommand ?? inferred.test;

  let typecheck: CommandResult | null = null;
  if (typecheckScript !== null) {
    log(`型チェック実行: pnpm ${typecheckScript}`);
    typecheck = await runCommand(
      options.rootDir,
      "pnpm",
      ["run", typecheckScript],
      timeoutMs,
    );
    log(`  → ${typecheck.ok ? "成功" : "失敗"}`);
  } else {
    log("型チェック: スクリプトが見つからないためスキップ");
  }

  let tests: CommandResult | null = null;
  if (testScript !== null) {
    log(`テスト実行: pnpm ${testScript}`);
    tests = await runCommand(
      options.rootDir,
      "pnpm",
      ["run", testScript],
      timeoutMs,
    );
    log(`  → ${tests.ok ? "成功" : "失敗"}`);
  } else {
    log("テスト: スクリプトが見つからないためスキップ");
  }

  const executed = [typecheck, tests].filter(
    (r): r is CommandResult => r !== null && !r.skipped,
  );
  return {
    typecheck,
    tests,
    // 検証が1つも実行できなかった場合は「合格」とみなさない
    passed: executed.length > 0 && executed.every((r) => r.ok),
  };
}
