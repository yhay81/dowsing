/**
 * Change-unit stream extraction for the co-change study.
 *
 * Mirrors collectGitHistory (packages/cli/src/core/git/log.ts) in calendar
 * mode, flag for flag:
 *   git log --no-merges -z --numstat -M -C --since --until
 * with the same NUL-token parser, the same rename alias resolution (old path
 * resolved forward to its newest name across the collected stream), the same
 * bot / format-only / ignore-revs exclusions (bot patterns imported from
 * common.mjs, which is the vetted mirror of the CLI patterns), and the same
 * EXCLUDED_PATH_PATTERNS list (the CLI's list, which is wider than the
 * harness pathspecs: lockfiles, .map/.snap).
 *
 * On top of the CLI stream it records what the study needs and the CLI does
 * not keep: per-CU adds/dels (for the shipped presentPaths rule — a partner
 * deleted before the firing point must not fire) and the set of files alive
 * at the stream start.
 *
 * Known divergences from the shipped pipeline, stated here once:
 *   - .git-blame-ignore-revs is read from HEAD's blob (the benchmark clones
 *     are --no-checkout); the shipped tool reads the checkout. The HEAD-era
 *     file is applied across the whole replay.
 *   - The shipped `dowsing diff` matches the PR's raw --no-renames paths
 *     against the report's rename-resolved paths; the study works entirely in
 *     rename-resolved identity space. For firing points that involve a rename
 *     in the same CU this can differ; for plain edits (the overwhelming case)
 *     it is identical.
 */
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { BOT_EMAIL, BOT_NAME } from "./common.mjs";

/** Mirror of EXCLUDED_PATH_PATTERNS in packages/cli/src/core/git/log.ts. */
const EXCLUDED_PATH_RE = [
  /(^|\/)node_modules\//,
  /(^|\/)(dist|build|out|coverage|\.next|\.turbo)\//,
  /(^|\/)vendor\//,
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|composer\.lock|Gemfile\.lock)$/,
  /\.min\.(js|cjs|mjs|css)$/,
  /\.(map|snap)$/,
  /(^|\/)(generated|__generated__)\//,
  /\.(generated|gen)\.(ts|tsx|js|mjs|cjs)$/,
];
export const isExcludedPath = (path) =>
  EXCLUDED_PATH_RE.some((re) => re.test(path));

const DEFAULT_MAX_CHANGESET = 50; // log.ts DEFAULT_MAX_CHANGESET

function runGit(cwd, args, onLine) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("git", args, { cwd });
    const dec = new StringDecoder("utf8");
    const errChunks = [];
    let rest = "";
    child.stdout.on("data", (chunk) => {
      rest += dec.write(chunk);
      let from = 0;
      let idx = rest.indexOf("\0", from);
      while (idx !== -1) {
        onLine(rest.slice(from, idx));
        from = idx + 1;
        idx = rest.indexOf("\0", from);
      }
      rest = rest.slice(from);
    });
    child.stderr.on("data", (c) => errChunks.push(c));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `git ${args[0]} exit ${code}: ${Buffer.concat(errChunks).toString("utf8").slice(0, 300)}`,
          ),
        );
        return;
      }
      rest += dec.end();
      if (rest !== "") onLine(rest);
      resolvePromise();
    });
  });
}

function runGitCapture(cwd, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("git", args, { cwd });
    const chunks = [];
    const errChunks = [];
    child.stdout.on("data", (c) => chunks.push(c));
    child.stderr.on("data", (c) => errChunks.push(c));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolvePromise(Buffer.concat(chunks).toString("utf8"));
      else
        reject(
          new Error(
            `git ${args[0]} exit ${code}: ${Buffer.concat(errChunks).toString("utf8").slice(0, 300)}`,
          ),
        );
    });
  });
}

/** Pretty format mirroring log.ts PRETTY, with %ct for replay ordering. */
const PRETTY = "format:%x00C%x00%H%x00%ct%x00%aN%x00%aE%x00%s";
const HEADER_FIELDS = 5;

/**
 * NUL-token numstat parser — a port of parseGitLogStream (log.ts), including
 * the subject/first-numstat cohabitation and the rename triple form.
 */
async function numstatLog(cwd, { sinceISO, untilISO, whitespace }) {
  const args = ["log", "--no-merges", "-z", "--numstat", "-M", "-C"];
  args.push(`--since=${sinceISO}`);
  args.push(`--pretty=${PRETTY}`);
  args.push(`--until=${untilISO}`);
  if (whitespace) args.push("-w", "--ignore-blank-lines");

  const commits = [];
  let current = null;
  let headerRemaining = 0;
  const headerFields = [];
  let pendingRename = null;
  let pendingRenameFrom = null;
  const numstat = /^(\d+|-)\t(\d+|-)\t(.*)$/s;
  const toCount = (s) => (s === "-" ? null : Number(s));

  const processBody = (token) => {
    if (token === "C") {
      headerRemaining = HEADER_FIELDS;
      headerFields.length = 0;
      return;
    }
    const m = numstat.exec(token);
    if (m === null || current === null) return;
    const added = toCount(m[1] ?? "-");
    const deleted = toCount(m[2] ?? "-");
    const path = m[3] ?? "";
    if (path === "") {
      pendingRename = { added, deleted };
    } else {
      current.files.push({ path, added, deleted });
    }
  };

  const handleToken = (rawToken) => {
    if (headerRemaining > 0) {
      if (headerRemaining === 1) {
        const newline = rawToken.indexOf("\n");
        const subject = newline === -1 ? rawToken : rawToken.slice(0, newline);
        const remainder = newline === -1 ? "" : rawToken.slice(newline + 1);
        headerFields.push(subject);
        headerRemaining = 0;
        current = {
          hash: headerFields[0] ?? "",
          t: Number(headerFields[1] ?? "0"),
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

  await runGit(cwd, args, handleToken);
  return commits;
}

/**
 * A/D/R events per commit for presence tracking:
 * git log --no-merges -z --name-status -M -C.
 *
 * Empirically verified -z layout (see the probe in the study notes):
 *   \0MARK\0<hash>\n<status>\0<path>\0<status>\0<path>\0 ... \0\0MARK\0...
 * Every status is its own NUL token (D / A / M / R<score> / C<score>; R and C
 * carry two path tokens, old then new). The first status of a commit arrives
 * glued to the hash token after a newline, exactly like the shipped numstat
 * parser's subject/first-entry cohabitation.
 */
const STATUS_MARK = "@@dv-cochange-cu@@";
const STATUS_RE = /^[ACDMRTUXB]\d*$/;

async function nameStatusLog(cwd, { sinceISO, untilISO }) {
  const args = [
    "log",
    "--no-merges",
    "-z",
    "--name-status",
    "-M",
    "-C",
    `--since=${sinceISO}`,
    `--pretty=format:%x00${STATUS_MARK}%x00%H`,
    `--until=${untilISO}`,
  ];
  const byHash = new Map();
  let current = null;
  let expectHash = false;
  let pendingStatus = null;
  let pendingFirstPath = null;

  const feedStatus = (token) => {
    if (current === null) return;
    if (pendingStatus === null) {
      if (STATUS_RE.test(token)) pendingStatus = token;
      // anything else here (empty boundary tokens, stray newlines) is not a
      // status and cannot start an entry — ignore it
      return;
    }
    const kind = pendingStatus[0];
    if ((kind === "R" || kind === "C") && pendingFirstPath === null) {
      pendingFirstPath = token;
      return;
    }
    current.push({ kind, path: token, from: pendingFirstPath });
    pendingStatus = null;
    pendingFirstPath = null;
  };

  await runGit(cwd, args, (token) => {
    if (token === STATUS_MARK) {
      expectHash = true;
      pendingStatus = null;
      pendingFirstPath = null;
      return;
    }
    if (expectHash) {
      const newline = token.indexOf("\n");
      const hash = newline === -1 ? token : token.slice(0, newline);
      current = [];
      byHash.set(hash, current);
      expectHash = false;
      if (newline !== -1) {
        const remainder = token.slice(newline + 1);
        if (remainder !== "") feedStatus(remainder);
      }
      return;
    }
    feedStatus(token);
  });
  return byHash;
}

/** Mirror of readIgnoreRevs, reading the blob at HEAD (clones lack a checkout). */
async function ignoreRevsAtHead(cwd) {
  try {
    const text = await runGitCapture(cwd, [
      "show",
      "HEAD:.git-blame-ignore-revs",
    ]);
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

/**
 * Extract the study stream for one repository.
 *
 * Returns {
 *   cus: chronological array of { h, t, a (author email, lowercased),
 *        files (identity paths, post-exclusion), raw (pre-exclusion count,
 *        for the shipped isLarge bookkeeping), adds, dels },
 *   aliveAtStart: identity paths present at the stream start,
 *   meta: { seedISO, endISO, headRev, seedRev, stats },
 * }
 */
export async function extractCoChangeStream(cloneDir, opts) {
  const { seedISO, endISO, log = () => {} } = opts;

  const headRev = (await runGitCapture(cloneDir, ["rev-parse", "HEAD"])).trim();
  const seedRevOut = await runGitCapture(cloneDir, [
    "rev-list",
    "-1",
    "--first-parent",
    `--before=${seedISO}T00:00:00Z`,
    "HEAD",
  ]);
  const seedRev = seedRevOut.trim() === "" ? null : seedRevOut.trim();

  const [raw, wRaw, statusByHash, ignoreRevs] = await Promise.all([
    numstatLog(cloneDir, {
      sinceISO: seedISO,
      untilISO: endISO,
      whitespace: false,
    }),
    numstatLog(cloneDir, {
      sinceISO: seedISO,
      untilISO: endISO,
      whitespace: true,
    }),
    nameStatusLog(cloneDir, { sinceISO: seedISO, untilISO: endISO }),
    ignoreRevsAtHead(cloneDir),
  ]);
  log(`  git log: ${raw.length} raw commits`);

  // Format-only detection — the collectGitHistory logic verbatim.
  const formatOnlyHashes = new Set();
  const wByHash = new Map(wRaw.map((c) => [c.hash, c]));
  for (const c of raw) {
    if (c.files.length === 0) continue;
    const w = wByHash.get(c.hash);
    if (w === undefined) continue;
    if (w.files.length === 0) {
      formatOnlyHashes.add(c.hash);
      continue;
    }
    const allZero = w.files.every(
      (f) => (f.added ?? 1) === 0 && (f.deleted ?? 1) === 0,
    );
    const hasNonRenameEntry = w.files.some((f) => f.renamedFrom === undefined);
    if (allZero && hasNonRenameEntry) formatOnlyHashes.add(c.hash);
  }

  // Rename alias resolution — newest first, old path -> resolved new path,
  // exactly as collectGitHistory builds it (raw arrives newest first).
  const alias = new Map();
  const resolvePath = (p) => {
    let cur = p;
    const seen = new Set();
    while (alias.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = alias.get(cur) ?? cur;
    }
    return cur;
  };

  const stats = {
    raw: raw.length,
    bots: 0,
    formatOnly: 0,
    ignoreRevs: 0,
    large: 0,
    cus: 0,
  };

  const cusNewestFirst = [];
  for (const c of raw) {
    const files = [];
    for (const f of c.files) {
      if (f.renamedFrom !== undefined) {
        alias.set(f.renamedFrom, resolvePath(f.path));
      }
      if (isExcludedPath(f.path)) continue;
      files.push(resolvePath(f.path));
    }
    const isBot = BOT_NAME.test(c.authorName) || BOT_EMAIL.test(c.authorEmail);
    const isIgnored =
      ignoreRevs.has(c.hash) ||
      [...ignoreRevs].some((rev) => c.hash.startsWith(rev));
    const isFormatOnly = formatOnlyHashes.has(c.hash);
    if (isBot) stats.bots += 1;
    if (isIgnored) stats.ignoreRevs += 1;
    if (isFormatOnly && !isBot && !isIgnored) stats.formatOnly += 1;
    if (isBot || isIgnored || isFormatOnly) continue;
    if (c.files.length > DEFAULT_MAX_CHANGESET) stats.large += 1;

    const adds = [];
    const dels = [];
    for (const ev of statusByHash.get(c.hash) ?? []) {
      if (isExcludedPath(ev.path)) continue;
      if (ev.kind === "A") adds.push(resolvePath(ev.path));
      else if (ev.kind === "D") dels.push(resolvePath(ev.path));
      // R keeps the identity alive under its resolved name; no event needed.
    }
    cusNewestFirst.push({
      h: c.hash.slice(0, 10),
      t: c.t,
      a: c.authorEmail.toLowerCase(),
      files,
      raw: c.files.length,
      adds,
      dels,
    });
    stats.cus += 1;
  }
  const cus = cusNewestFirst.reverse();

  // Files alive at the stream start, in identity space.
  const aliveAtStart = [];
  if (seedRev !== null) {
    const names = (
      await runGitCapture(cloneDir, [
        "ls-tree",
        "-r",
        "-z",
        "--name-only",
        seedRev,
      ])
    )
      .split("\0")
      .filter((p) => p !== "" && !isExcludedPath(p));
    for (const name of names) aliveAtStart.push(resolvePath(name));
  }

  return {
    cus,
    aliveAtStart,
    meta: { seedISO, endISO, headRev, seedRev, stats },
  };
}
