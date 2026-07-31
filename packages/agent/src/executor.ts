import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * エージェント実行基盤の抽象（docs/05-architecture.md レイヤ2/3）。
 *
 * 第一候補は **Claude Code CLI へのサブプロセス委任**（PoC の結果、docs/06-stack.md）:
 * ユーザーの既存の認証・権限設定・MCP にそのまま乗れるため、
 * API キーの追加設定なしに動く（zero-friction 原則）。実行コストも取得できる。
 *
 * Claude Code がない環境（CI 等）向けに、ANTHROPIC_API_KEY があれば
 * Anthropic SDK 経由へフォールバックする。
 */

export type ExecutorKind = "claude-cli" | "api" | "none";

export interface ExecutorAvailability {
  kind: ExecutorKind;
  /** 人間向けの説明（未設定時の案内に使う） */
  detail: string;
  claudeCliVersion?: string;
}

export interface RunOptions {
  /** 作業ディレクトリ */
  cwd: string;
  prompt: string;
  /** ファイル変更を許可するか。false なら読み取り専用（plan モード） */
  allowEdits: boolean;
  /** 使うモデル（未指定なら Claude Code の既定） */
  model?: string;
  maxTurns?: number;
  /** 追加で読み書きを許可するディレクトリ */
  addDirs?: string[];
  /** タイムアウト（ms）。既定 10 分 */
  timeoutMs?: number;
  /** 進捗ログ */
  log?: (line: string) => void;
}

export interface RunResult {
  text: string;
  isError: boolean;
  turns: number;
  /** 実行コスト（USD）。取得できなければ null */
  costUsd: number | null;
  durationMs: number;
  /** 権限で拒否されたツール呼び出し数 */
  permissionDenials: number;
  /** 失敗原因の切り分け用（error_max_turns など） */
  stopReason: string | null;
}

interface ClaudeResultEntry {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  num_turns?: number;
  total_cost_usd?: number;
  duration_ms?: number;
  result?: string;
  permission_denials?: unknown[];
  stop_reason?: string;
}

/** 利用可能な実行基盤を検出する */
export async function detectExecutor(): Promise<ExecutorAvailability> {
  try {
    const { stdout } = await execFileAsync("claude", ["--version"], {
      timeout: 15_000,
    });
    const version = stdout.trim();
    return {
      kind: "claude-cli",
      detail: `Claude Code CLI (${version}) を使用します。既存の認証・権限設定に従います。`,
      claudeCliVersion: version,
    };
  } catch {
    // Claude Code がない場合は API キーを見る
  }
  if (
    process.env["ANTHROPIC_API_KEY"] !== undefined &&
    process.env["ANTHROPIC_API_KEY"] !== ""
  ) {
    return {
      kind: "api",
      detail:
        "ANTHROPIC_API_KEY を使用します（診断のみ。修正実行は Claude Code が必要）。",
    };
  }
  return {
    kind: "none",
    detail:
      "実行基盤がありません。Claude Code をインストールするか ANTHROPIC_API_KEY を設定してください。",
  };
}

/**
 * Claude Code CLI を非対話（-p）で実行する。
 * 出力は JSON 配列で、最後の `result` エントリに結果とコストが入る。
 */
export function runClaudeCli(options: RunOptions): Promise<RunResult> {
  const args = [
    "-p",
    options.prompt,
    "--output-format",
    "json",
    // 読み取り専用のときは plan モードで副作用を止める
    "--permission-mode",
    options.allowEdits ? "acceptEdits" : "plan",
    "--max-turns",
    String(options.maxTurns ?? 20),
  ];
  if (options.model !== undefined) args.push("--model", options.model);
  for (const dir of options.addDirs ?? []) args.push("--add-dir", dir);

  return new Promise<RunResult>((resolvePromise, rejectPromise) => {
    const child = spawn("claude", args, {
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => err.push(c));

    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      rejectPromise(
        new Error(
          `claude の実行がタイムアウトしました (${options.timeoutMs ?? 600_000}ms)`,
        ),
      );
    }, options.timeoutMs ?? 600_000);

    child.on("error", (error) => {
      clearTimeout(timeout);
      rejectPromise(error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      const stdout = Buffer.concat(out).toString("utf8");
      if (stdout.trim() === "") {
        rejectPromise(
          new Error(
            `claude が出力を返しませんでした (exit ${code}): ${Buffer.concat(err).toString("utf8").slice(0, 300)}`,
          ),
        );
        return;
      }
      let entries: ClaudeResultEntry[];
      try {
        const parsed: unknown = JSON.parse(stdout);
        entries = Array.isArray(parsed)
          ? (parsed as ClaudeResultEntry[])
          : [parsed as ClaudeResultEntry];
      } catch {
        rejectPromise(new Error("claude の JSON 出力を解析できませんでした"));
        return;
      }
      const final =
        [...entries].reverse().find((e) => e.type === "result") ??
        entries[entries.length - 1];
      resolvePromise({
        text: String(final?.result ?? ""),
        isError: final?.is_error === true,
        turns: final?.num_turns ?? 0,
        costUsd: final?.total_cost_usd ?? null,
        durationMs: final?.duration_ms ?? 0,
        permissionDenials: (final?.permission_denials ?? []).length,
        // subtype は error_max_turns 等、失敗理由が入る
        stopReason: final?.subtype ?? final?.stop_reason ?? null,
      });
    });
  });
}

/** JSON を含むテキストから最初の JSON オブジェクト/配列を取り出す */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.search(/[[{]/);
  if (start === -1) throw new Error("応答に JSON が含まれていません");
  // 末尾から順に閉じ括弧を探して部分文字列をパースする
  for (let end = candidate.length; end > start; end -= 1) {
    const slice = candidate.slice(start, end);
    const last = slice.trimEnd().at(-1);
    if (last !== "}" && last !== "]") continue;
    try {
      return JSON.parse(slice) as unknown;
    } catch {
      continue;
    }
  }
  throw new Error("応答の JSON を解析できませんでした");
}

/**
 * エージェントのエラーを人間に読める 1 行にする。
 *
 * Claude Code は失敗時も `subtype: "success"` を返すことがあり、実際の理由は
 * `result` テキストにしか入らない（例: 利用上限に達した場合）。stopReason だけを
 * 出していたときは「エージェントがエラーを返しました (success)」となり、
 * 原因究明の役に立たなかった。
 */
export function describeAgentError(run: RunResult): string {
  const detail = run.text.trim().replace(/\s+/g, " ").slice(0, 300);
  const reason =
    run.stopReason === null || run.stopReason === "success"
      ? null
      : run.stopReason;
  const parts = [
    "エージェントがエラーを返しました",
    reason === null ? null : `(${reason})`,
    detail === "" ? null : `: ${detail}`,
  ].filter((p) => p !== null);
  return parts.join("");
}
