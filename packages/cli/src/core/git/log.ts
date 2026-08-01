import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import { join } from "node:path";
import type {
  CollectGitHistoryOptions,
  GitCommit,
  GitExclusionStats,
  GitFileChange,
  GitHistory,
} from "./types.js";

/** カレンダーモード（--since/--until 明示時）だけで使う後方互換の既定 */
const DEFAULT_SINCE = "12 months ago";
const DEFAULT_MAX_CHANGESET = 50;
/**
 * 固有時間モードの既定窓: 直近 1000 変更単位。絶対時間（12 か月）は速度の
 * 違うリポジトリ間で意味が揃わないため、証拠の量（コミット数）で窓を切る。
 * 1000 は時計ではなく解像度・標本サイズの選択（10 分位と同種の慣用値）。
 */
const DEFAULT_WINDOW_COMMITS = 1000;

/**
 * churn/coupling の対象にしないパス（docs/09-pitfalls.md #2）。
 * 生成物・vendored・lockfile・minified は振る舞い分析のノイズになる。
 */
const EXCLUDED_PATH_PATTERNS: RegExp[] = [
  /(^|\/)node_modules\//,
  /(^|\/)(dist|build|out|coverage|\.next|\.turbo)\//,
  /(^|\/)vendor\//,
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|composer\.lock|Gemfile\.lock)$/,
  /\.min\.(js|cjs|mjs|css)$/,
  /\.(map|snap)$/,
  // 自動生成コード（偽 churn の代表例。ドッグフーディングで実証）
  /(^|\/)(generated|__generated__)\//,
  /\.(generated|gen)\.(ts|tsx|js|mjs|cjs)$/,
];

/**
 * bot 判定（docs/09-pitfalls.md #7）。`[bot]` 括弧付きは GitHub App の規約だが、
 * 括弧なしの機械アカウントが実在し churn を汚染する（実測: storybook-bot が
 * リリースごとにバージョンファイルを書き換え、storybook の churn 首位を占拠。
 * Angular Robot は依存更新のみ 1,200 コミット/2年。docs/11 addendum）。
 * 名前は末尾の独立トークン `bot`/`robot`、メールはローカル部末尾の
 * `-bot`/`+…-bot` だけを見る。部分文字列では人間を巻き込むため見ない
 * （実在の反例: stevenprobot@gmail.com、universal-robots.com、姓 Talbot/Bot）。
 * 名前側で空白区切り（"Jan Bot" はオランダ語圏の実在人名）を除外しているのも
 * 同じ理由。
 */
const BOT_AUTHOR_PATTERN = /\[bot\]|(^|[-_.])(ro)?bot$/i;
const BOT_EMAIL_PATTERN =
  /(^|\.)(dependabot|renovate|github-actions|greenkeeper)(\[bot\])?@|\[bot\]@users\.noreply|[-+](ro)?bot@/i;

export function isExcludedPath(path: string): boolean {
  return EXCLUDED_PATH_PATTERNS.some((re) => re.test(path));
}

function isBotAuthor(name: string, email: string): boolean {
  return BOT_AUTHOR_PATTERN.test(name) || BOT_EMAIL_PATTERN.test(email);
}

/** pretty フォーマット: \0C\0hash\0date\0name\0email\0subject（コミット境界を NUL で確定させる） */
const PRETTY = "format:%x00C%x00%H%x00%aI%x00%aN%x00%aE%x00%s";
const HEADER_FIELDS = 5;

interface RawCommit {
  hash: string;
  date: string;
  authorName: string;
  authorEmail: string;
  subject: string;
  files: RawFileChange[];
}

interface RawFileChange {
  path: string;
  renamedFrom?: string;
  added: number | null;
  deleted: number | null;
}

function runGit(root: string, args: string[]): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("git", args, { cwd: root });
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => errChunks.push(c));
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      if (code === 0) {
        resolvePromise(Buffer.concat(chunks).toString("utf8"));
      } else {
        rejectPromise(
          new Error(
            `git ${args[0]} failed (exit ${code}): ${Buffer.concat(errChunks).toString("utf8").slice(0, 500)}`,
          ),
        );
      }
    });
  });
}

/**
 * `git log -z --numstat` の出力を streaming にパースする。
 * トークンは NUL 区切り。数値集計トークンは "added\tdeleted\tpath"、
 * リネームは "added\tdeleted\t" + 独立トークン oldpath, newpath の3つ組で届く。
 */
export async function parseGitLogStream(
  stream: AsyncIterable<Buffer | string>,
): Promise<RawCommit[]> {
  const commits: RawCommit[] = [];
  let buffer = "";
  let current: RawCommit | null = null;
  /** 0 = 通常。>0 = コミットヘッダの残りフィールド数 */
  let headerRemaining = 0;
  const headerFields: string[] = [];
  /** リネーム形式の numstat を読んだ後、old/new パスの2トークンを待つ */
  let pendingRename: { added: number | null; deleted: number | null } | null =
    null;
  let pendingRenameFrom: string | null = null;

  const numstat = /^(\d+|-)\t(\d+|-)\t(.*)$/s;
  const toCount = (s: string): number | null => (s === "-" ? null : Number(s));

  /** numstat エントリ or レコード開始マーカーを処理する */
  const processBody = (token: string): void => {
    if (token === "C") {
      headerRemaining = HEADER_FIELDS;
      headerFields.length = 0;
      return;
    }
    const m = numstat.exec(token);
    if (m === null || current === null) return; // 区切りの空トークン等は無視
    const added = toCount(m[1] ?? "-");
    const deleted = toCount(m[2] ?? "-");
    const path = m[3] ?? "";
    if (path === "") {
      // リネーム形式: パス欄が空で、続く 2 トークンが old / new パス
      pendingRename = { added, deleted };
    } else {
      current.files.push({ path, added, deleted });
    }
  };

  const handleToken = (rawToken: string): void => {
    if (headerRemaining > 0) {
      if (headerRemaining === 1) {
        // 最終フィールド（subject）。pretty 出力と numstat は改行で連結されるため、
        // subject と最初の numstat エントリが同一トークンに同居する。
        const newline = rawToken.indexOf("\n");
        const subject = newline === -1 ? rawToken : rawToken.slice(0, newline);
        const remainder = newline === -1 ? "" : rawToken.slice(newline + 1);
        headerFields.push(subject);
        headerRemaining = 0;
        current = {
          hash: headerFields[0] ?? "",
          date: headerFields[1] ?? "",
          authorName: headerFields[2] ?? "",
          authorEmail: headerFields[3] ?? "",
          subject: headerFields[4] ?? "",
          files: [],
        };
        commits.push(current);
        if (remainder !== "") processBody(remainder);
      } else {
        headerFields.push(rawToken);
        headerRemaining -= 1;
      }
      return;
    }
    if (pendingRename !== null) {
      if (pendingRenameFrom === null) {
        pendingRenameFrom = rawToken;
      } else {
        current?.files.push({
          path: rawToken,
          renamedFrom: pendingRenameFrom,
          added: pendingRename.added,
          deleted: pendingRename.deleted,
        });
        pendingRename = null;
        pendingRenameFrom = null;
      }
      return;
    }
    processBody(rawToken);
  };

  // StringDecoder を使う理由: git の出力は Buffer で届き、チャンク境界は
  // UTF-8 のマルチバイト文字の途中に落ちうる。chunk.toString("utf8") だと
  // その文字が U+FFFD に化ける。日本語のコミット subject や著者名で実際に起きる
  // （著者名が化けると mailmap の名寄せも外れる）。
  const decoder = new StringDecoder("utf8");

  for await (const chunk of stream) {
    buffer +=
      typeof chunk === "string" ? chunk : decoder.write(Buffer.from(chunk));
    // start を進めるだけにして、バッファの再確保はチャンクごとに 1 回に抑える。
    // 以前はトークンごとに buffer = buffer.slice(...) していたため、
    // 1 チャンクに数百トークン入る大規模リポジトリで O(トークン数²) になっていた。
    let start = 0;
    let index = buffer.indexOf("\0", start);
    while (index !== -1) {
      handleToken(buffer.slice(start, index));
      start = index + 1;
      index = buffer.indexOf("\0", start);
    }
    if (start > 0) buffer = buffer.slice(start);
  }
  buffer += decoder.end();
  if (buffer.length > 0) handleToken(buffer);
  return commits;
}

function gitLogArgs(options: {
  since: string | null;
  until: string | null;
  maxCount: number | null;
  whitespaceInsensitive: boolean;
}): string[] {
  const args = ["log", "--no-merges", "-z", "--numstat", "-M", "-C"];
  if (options.since !== null) args.push(`--since=${options.since}`);
  if (options.maxCount !== null) args.push(`-n`, String(options.maxCount));
  args.push(`--pretty=${PRETTY}`);
  if (options.until !== null) args.push(`--until=${options.until}`);
  if (options.whitespaceInsensitive) args.push("-w", "--ignore-blank-lines");
  return args;
}

async function streamGitLog(
  root: string,
  args: string[],
): Promise<RawCommit[]> {
  const child = spawn("git", args, { cwd: root });
  const errChunks: Buffer[] = [];
  child.stderr.on("data", (c: Buffer) => errChunks.push(c));
  const done = new Promise<void>((resolvePromise, rejectPromise) => {
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      if (code === 0) resolvePromise();
      else
        rejectPromise(
          new Error(
            `git log failed (exit ${code}): ${Buffer.concat(errChunks).toString("utf8").slice(0, 500)}`,
          ),
        );
    });
  });
  const commits = await parseGitLogStream(child.stdout);
  await done;
  return commits;
}

async function readIgnoreRevs(root: string): Promise<Set<string>> {
  try {
    const text = await readFile(join(root, ".git-blame-ignore-revs"), "utf8");
    return new Set(
      text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^[0-9a-f]{7,40}$/i.test(line)),
    );
  } catch {
    return new Set();
  }
}

async function countMerges(
  root: string,
  since: string,
  until: string | null,
): Promise<number> {
  const args = ["rev-list", "--count", "--merges", `--since=${since}`, "HEAD"];
  if (until !== null) args.splice(4, 0, `--until=${until}`);
  try {
    return Number((await runGit(root, args)).trim()) || 0;
  } catch {
    return 0;
  }
}

/** 固有時間モード用: 窓の最古コミットより後にあるマージ数 */
async function countMergesAfter(
  root: string,
  oldest: string | null,
): Promise<number> {
  if (oldest === null) return 0;
  try {
    return (
      Number(
        (
          await runGit(root, [
            "rev-list",
            "--count",
            "--merges",
            `${oldest}..HEAD`,
          ])
        ).trim(),
      ) || 0
    );
  } catch {
    return 0;
  }
}

async function isShallow(root: string): Promise<boolean> {
  try {
    return (
      (await runGit(root, ["rev-parse", "--is-shallow-repository"])).trim() ===
      "true"
    );
  } catch {
    return false;
  }
}

/**
 * git 履歴を収集する。docs/09-pitfalls.md のチェックリストを実装:
 * --no-merges / %aN %aE (mailmap) / -M -C (リネーム) / bot 除外 /
 * .git-blame-ignore-revs / -w による format-only 検出 / 巨大 changeset マーク /
 * generated・lockfile パス除外 / shallow 警告 / 除外件数の集計。
 */
export async function collectGitHistory(
  root: string,
  options: CollectGitHistoryOptions = {},
): Promise<GitHistory> {
  // since / until のどちらかが明示されたときだけカレンダーモード。既定は
  // 固有時間モード: 直近 windowCommits 変更単位を窓にする。
  const calendarMode =
    options.since !== undefined || options.until !== undefined;
  const since = calendarMode ? (options.since ?? DEFAULT_SINCE) : null;
  const until = calendarMode ? (options.until ?? null) : null;
  const windowCommits = calendarMode
    ? null
    : (options.maxCommits ?? DEFAULT_WINDOW_COMMITS);
  // 除外（bot / format-only / ignore-revs）で目減りしても窓が埋まるよう
  // 余裕をもって取得し、選別後に windowCommits 件へ切り詰める。実測の除外率は
  // 1 割前後なので 1.5 倍 + 200 で足りる。それでも不足したときは
  // commitCount < windowCommits として出力に現れる（透明性原則）。
  const rawCap =
    windowCommits === null ? null : Math.ceil(windowCommits * 1.5) + 200;
  const maxChangeset = options.maxChangesetSize ?? DEFAULT_MAX_CHANGESET;
  const detectFormatOnly = options.detectFormatOnly ?? true;

  const [raw, ignoreRevs, shallow] = await Promise.all([
    streamGitLog(
      root,
      gitLogArgs({
        since,
        until,
        maxCount: rawCap,
        whitespaceInsensitive: false,
      }),
    ),
    readIgnoreRevs(root),
    isShallow(root),
  ]);

  // format-only 検出: -w --ignore-blank-lines で差分が消えるコミット（2パス目）。
  // 通常パスでは変更があるのに -w パスでは全ファイル 0/0（または numstat 自体が消える）なら
  // 空白・整形のみのコミットと判定する。
  const formatOnlyHashes = new Set<string>();
  if (detectFormatOnly && raw.length > 0) {
    const wRaw = await streamGitLog(
      root,
      gitLogArgs({
        since,
        until,
        maxCount: rawCap,
        whitespaceInsensitive: true,
      }),
    );
    const wByHash = new Map(wRaw.map((c) => [c.hash, c]));
    for (const c of raw) {
      if (c.files.length === 0) continue;
      const w = wByHash.get(c.hash);
      if (w === undefined) continue;
      // -w では空白のみの変更は numstat エントリごと消える。
      // 通常パスに変更があるのに -w パスで消えていれば format-only。
      if (w.files.length === 0) {
        formatOnlyHashes.add(c.hash);
        continue;
      }
      // 残ったエントリが全て 0/0 の場合: 純リネーム（全エントリがリネーム）は
      // 変更として保持し、それ以外（mode 変更等）は format-only 扱い。
      const allZero = w.files.every(
        (f) => (f.added ?? 1) === 0 && (f.deleted ?? 1) === 0,
      );
      const hasNonRenameEntry = w.files.some(
        (f) => f.renamedFrom === undefined,
      );
      if (allZero && hasNonRenameEntry) formatOnlyHashes.add(c.hash);
    }
  }

  // リネーム追跡: 新→旧の順に届くので、旧パス→最新パスの別名表を育てる
  const alias = new Map<string, string>();
  const resolvePath = (p: string): string => {
    let cur = p;
    const seen = new Set<string>();
    while (alias.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = alias.get(cur) ?? cur;
    }
    return cur;
  };

  const exclusions: GitExclusionStats = {
    merges: 0,
    bots: 0,
    formatOnly: 0,
    ignoreRevs: 0,
    largeChangesets: 0,
  };

  const commits: GitCommit[] = [];
  for (const c of raw) {
    // 固有時間モード: 窓が埋まったら打ち切る。raw は新しい順で、リネームの
    // 別名表は自分より新しいコミットからしか要らないので、途中で止めて安全。
    if (windowCommits !== null && commits.length >= windowCommits) break;
    const files: GitFileChange[] = [];
    for (const f of c.files) {
      if (f.renamedFrom !== undefined) {
        alias.set(f.renamedFrom, resolvePath(f.path));
      }
      if (isExcludedPath(f.path)) continue;
      files.push({
        path: resolvePath(f.path),
        ...(f.renamedFrom !== undefined ? { renamedFrom: f.renamedFrom } : {}),
        added: f.added,
        deleted: f.deleted,
      });
    }

    const isBot = isBotAuthor(c.authorName, c.authorEmail);
    const isIgnored =
      ignoreRevs.has(c.hash) ||
      [...ignoreRevs].some((rev) => c.hash.startsWith(rev));
    const isFormatOnly = formatOnlyHashes.has(c.hash);
    const isLarge = c.files.length > maxChangeset;

    if (isBot) exclusions.bots += 1;
    if (isIgnored) exclusions.ignoreRevs += 1;
    if (isFormatOnly && !isBot && !isIgnored) exclusions.formatOnly += 1;
    if (isLarge) exclusions.largeChangesets += 1;
    if (isBot || isIgnored || isFormatOnly) continue;

    commits.push({
      hash: c.hash,
      date: c.date,
      authorName: c.authorName,
      authorEmail: c.authorEmail,
      subject: c.subject,
      files,
      isBot,
      isFormatOnly,
      isIgnored,
      isLarge,
    });
  }

  // マージ数は情報提供目的（透明性）。カレンダーモードは日付範囲、固有時間
  // モードは「窓の最古コミット以降」で数える。
  exclusions.merges = calendarMode
    ? await countMerges(root, since ?? DEFAULT_SINCE, until)
    : await countMergesAfter(root, commits.at(-1)?.hash ?? null);

  return { commits, exclusions, shallow, since, until, windowCommits };
}
