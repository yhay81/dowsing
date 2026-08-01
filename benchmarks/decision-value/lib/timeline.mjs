/**
 * Stage 1 — timeline extraction (docs/11 §2, §3, §12.3).
 *
 * One chronological pass over the first-parent line of the default branch,
 * maintaining per-file line-age maps. Formula-independent; everything Stage 2
 * needs is derived from the result, so re-running after a formula change never
 * touches this code path.
 *
 * Diffs are read with `-w --unified=0`. `-w` hides count-preserving whitespace
 * edits (reindents) without desynchronising line positions; blank-line
 * insertions stay visible and are tracked with a per-line blank flag instead,
 * so they occupy positions but never count as births or rework. (The spec
 * originally said `--ignore-blank-lines`; that flag hides count-CHANGING edits
 * and would silently shift every later hunk position — docs/11 §3.3 as
 * amended.)
 *
 * A CU whose every hunk rewrites literal values only (version bumps) is
 * excluded like bots and sweeps — docs/11 §2.2 as amended, addendum item 9,
 * mirroring the tool's AST value-only verdict.
 */
import { execFile, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { promisify } from "node:util";
import {
  ANALYSABLE,
  BOT_EMAIL,
  BOT_NAME,
  DTS,
  EXCLUDED_PATHSPECS,
  FIX_LOOSE,
  FIX_STRICT,
  FLAG_BLANK,
  FLAG_EX,
  INCLUDE_PATHSPECS,
  NEWBORN_DAYS,
  REFACTOR,
  REVERT,
  REVERT_BODY,
  REWORK_BUCKETS_DAYS,
  SWEEP_SHARE,
  VALUE_ONLY_MAX_LINES,
  days,
  isBlankLine,
  isoToSec,
  lineFlags,
  lineTime,
  normalizeLineValues,
  packLine,
} from "./common.mjs";

const execFileAsync = promisify(execFile);

async function git(cwd, args, maxBuffer = 256 * 1024 * 1024) {
  const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer });
  return stdout;
}

const MARK = "\x00CU\x00";

/**
 * Paths never tracked, mirroring EXCLUDED_PATH_PATTERNS in
 * packages/cli/src/core/git/log.ts. The log stream filters via pathspec;
 * ls-tree (initial snapshot) has no pathspec, so the same rules apply here.
 */
const EXCLUDED_PATH_RE = [
  /(^|\/)node_modules\//,
  /(^|\/)(dist|build|out|coverage|\.next|\.turbo)\//,
  /(^|\/)vendor\//,
  /(^|\/)(generated|__generated__)\//,
  /\.(generated|gen)\.(ts|tsx|js|mjs|cjs)$/,
  /\.min\.(js|cjs|mjs|css)$/,
];

function trackable(path) {
  return ANALYSABLE.test(path) && !EXCLUDED_PATH_RE.some((re) => re.test(path));
}

/** Last first-parent commit at or before unix time `sec`, or null. */
async function revAtOrBefore(cwd, headRev, sec) {
  const out = await git(cwd, [
    "rev-list",
    "-1",
    "--first-parent",
    `--before=@${sec}`,
    headRev,
  ]);
  const rev = out.trim();
  return rev === "" ? null : rev;
}

/** Per-line blank flags of every trackable file at a revision. */
async function snapshotTree(cwd, rev) {
  const names = (await git(cwd, ["ls-tree", "-r", "-z", "--name-only", rev]))
    .split("\0")
    .filter((p) => p !== "" && trackable(p));
  const result = new Map();
  await new Promise((resolvePromise, reject) => {
    const child = spawn("git", ["cat-file", "--batch"], { cwd });
    let idx = 0;
    let buf = Buffer.alloc(0);
    let expecting = null;
    const finish = () => {
      if (expecting.cur.length > 0)
        expecting.lines.push(expecting.cur.every((c) => c === 32 || c === 9));
      result.set(expecting.path, { blankFlags: expecting.lines });
      expecting = null;
      buf = buf.subarray(1); // trailing newline after each blob
    };
    child.stdout.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (expecting === null) {
          const nl = buf.indexOf(10);
          if (nl === -1) return;
          const header = buf.subarray(0, nl).toString("utf8");
          buf = buf.subarray(nl + 1);
          const parts = header.split(" ");
          const path = names[idx++];
          if (parts[1] === "missing" || parts[1] === "ambiguous") {
            result.set(path, { blankFlags: [] });
            continue;
          }
          expecting = {
            path,
            size: Number(parts[2]),
            got: 0,
            lines: [],
            cur: [],
          };
          if (expecting.size === 0) {
            if (buf.length === 0) return;
            finish();
            continue;
          }
          continue;
        }
        const need = expecting.size - expecting.got;
        const take = buf.subarray(0, Math.min(need, buf.length));
        for (const b of take) {
          if (b === 10) {
            expecting.lines.push(
              expecting.cur.every((c) => c === 32 || c === 9),
            );
            expecting.cur = [];
          } else expecting.cur.push(b);
        }
        expecting.got += take.length;
        buf = buf.subarray(take.length);
        if (expecting.got < expecting.size) return;
        if (buf.length === 0) return; // wait for the trailing newline
        finish();
      }
    });
    child.on("close", (code) =>
      code === 0
        ? resolvePromise()
        : reject(new Error(`cat-file exit ${code}`)),
    );
    child.on("error", reject);
    child.stdin.write(names.map((p) => `${rev}:${p}\n`).join(""));
    child.stdin.end();
  });
  return result;
}

function unquote(p) {
  if (p.startsWith('"') && p.endsWith('"')) {
    try {
      return JSON.parse(p);
    } catch {
      return p.slice(1, -1);
    }
  }
  return p;
}

const stripA = (p) => unquote(p).replace(/^a\//, "");
const stripB = (p) => unquote(p).replace(/^b\//, "");

/**
 * Extract the timeline of one repository.
 *
 * opts: { startISO, endISO, splitISOs, log? }
 * startISO must lie at least max(REWORK_BUCKETS_DAYS) before the earliest
 * window boundary the caller will score, or early deaths are misclassified as
 * ancient (docs/11 §3.3).
 */
export async function extractTimeline(cloneDir, opts) {
  const { startISO, endISO, splitISOs, log = () => {} } = opts;
  const startSec = isoToSec(startISO);
  const endSec = isoToSec(endISO);
  const headRev = (await git(cloneDir, ["rev-parse", "HEAD"])).trim();
  const endRev = await revAtOrBefore(cloneDir, headRev, endSec);
  if (endRev === null) throw new Error("no commit at or before endISO");
  const snapRev = await revAtOrBefore(cloneDir, headRev, startSec - 1);

  const files = [];
  const live = new Map();
  const lineArrays = [];
  const stats = {
    cus: 0,
    bots: 0,
    sweeps: 0,
    bumps: 0,
    invisible: 0,
    binarySkipped: 0,
    parseWarnings: 0,
  };

  function bornFile(path, t) {
    const id = files.length;
    files.push({
      id,
      birthT: t,
      deadT: null,
      pathHistory: [{ t: t ?? 0, path }],
    });
    live.set(path, id);
    lineArrays.push([]);
    return id;
  }

  if (snapRev !== null) {
    log(`  snapshot at ${snapRev.slice(0, 8)}`);
    const snap = await snapshotTree(cloneDir, snapRev);
    for (const [path, info] of snap) {
      const id = bornFile(path, null);
      const arr = lineArrays[id];
      for (const blank of info.blankFlags) arr.push(packLine(0, false, blank));
    }
    log(`  ${files.length} tracked files at snapshot`);
  }

  const cus = [];
  const snapshots = new Map();
  const splitQueue = [...splitISOs]
    .map((iso) => ({ iso, sec: isoToSec(iso) }))
    .sort((a, b) => a.sec - b.sec);

  /** Snapshot every split date <= sec (called BEFORE applying a CU at sec). */
  function takeSnapshotsUpTo(sec) {
    while (splitQueue.length > 0 && splitQueue[0].sec <= sec) {
      const { iso } = splitQueue.shift();
      const snap = new Map();
      for (const [path, id] of live) {
        if (DTS.test(path)) continue;
        const arr = lineArrays[id];
        let blanks = 0;
        for (const v of arr) if (lineFlags(v) & FLAG_BLANK) blanks++;
        snap.set(id, {
          path,
          lines: arr.length,
          nonBlank: arr.length - blanks,
        });
      }
      snapshots.set(iso, snap);
    }
  }

  const revertShas = [];

  function applyCU(cu) {
    if (cu.t > endSec) return;
    takeSnapshotsUpTo(cu.t);
    const bot = BOT_NAME.test(cu.authorName) || BOT_EMAIL.test(cu.authorEmail);

    const parsed = [];
    for (const s of cu.sections) {
      if (s.isBinary) {
        stats.binarySkipped++;
        continue;
      }
      const path = s.newPath ?? s.oldPath;
      if (path === null || !trackable(s.isDelete ? s.oldPath : path)) continue;
      let add = 0;
      let del = 0;
      for (const h of s.hunks) {
        del += h.delNonBlank;
        for (const b of h.blanks) if (!b) add++;
      }
      parsed.push({ s, add, del });
    }
    const touchedCount = parsed.filter((p) => p.add + p.del > 0).length;
    const sweep =
      live.size > 0 &&
      touchedCount >= 3 &&
      touchedCount / live.size > SWEEP_SHARE;
    // Bump CU: every touched section rewrites literal values only (version
    // bumps, build stamps — docs/11 §2.2 as amended). Excluded like sweeps:
    // its line births are marked excluded and its deletions are never rework.
    const sectionValueOnly = (s) =>
      s.hunks.length > 0 &&
      s.hunks.every(
        (h) => h.vLive && h.vDel.length > 0 && h.vAdds === h.vDel.length,
      );
    const bump =
      parsed.length > 0 && parsed.every((p) => sectionValueOnly(p.s));
    const excluded = bot || sweep || bump;
    if (bot) stats.bots++;
    if (sweep) stats.sweeps++;
    if (bump && !bot && !sweep) stats.bumps++;

    const isRevert = REVERT.test(cu.subject);
    const entry = {
      sha: cu.sha,
      t: cu.t,
      bot,
      sweep,
      bump,
      fixStrict: !isRevert && FIX_STRICT.test(cu.subject),
      fixLoose: !isRevert && FIX_LOOSE.test(cu.subject),
      revert: isRevert,
      refactor: REFACTOR.test(cu.subject),
      files: [],
    };
    if (isRevert) revertShas.push(cu.sha);

    for (const { s, add, del } of parsed) {
      let id;
      if (s.isNew) {
        id = live.has(s.newPath)
          ? live.get(s.newPath)
          : bornFile(s.newPath, cu.t);
      } else if (s.renamed) {
        id = live.get(s.oldPath);
        if (id === undefined) {
          id = bornFile(s.newPath, cu.t); // renamed in from outside the pathspec
        } else {
          live.delete(s.oldPath);
          live.set(s.newPath, id);
          files[id].pathHistory.push({ t: cu.t, path: s.newPath });
        }
      } else {
        id = live.get(s.oldPath ?? s.newPath);
        if (id === undefined) id = bornFile(s.newPath ?? s.oldPath, cu.t);
      }

      const arr = lineArrays[id];
      const file = files[id];
      let off = 0;
      let d14 = 0;
      let d30 = 0;
      let d60 = 0;
      let dNb = 0;
      for (const h of s.hunks) {
        const at = h.oldCount > 0 ? h.oldStart - 1 + off : h.oldStart + off;
        if (h.oldCount > 0) {
          const removed = arr.splice(at, h.oldCount);
          if (removed.length !== h.oldCount) stats.parseWarnings++;
          if (!excluded) {
            for (const v of removed) {
              const fl = lineFlags(v);
              if (fl & FLAG_EX || fl & FLAG_BLANK) continue;
              const bt = lineTime(v);
              if (bt === 0) continue; // ancient
              if (
                file.birthT !== null &&
                cu.t - file.birthT <= days(NEWBORN_DAYS)
              ) {
                dNb++;
                continue;
              }
              const age = cu.t - bt;
              if (age <= days(REWORK_BUCKETS_DAYS[0])) d14++;
              if (age <= days(REWORK_BUCKETS_DAYS[1])) d30++;
              if (age <= days(REWORK_BUCKETS_DAYS[2])) d60++;
            }
          }
        }
        if (h.blanks.length > 0) {
          const recs = h.blanks.map((blank) => packLine(cu.t, excluded, blank));
          arr.splice(at, 0, ...recs);
        }
        off += h.blanks.length - h.oldCount;
      }

      if (s.isDelete) {
        live.delete(s.oldPath);
        file.deadT = cu.t;
      }

      if (add + del > 0 || d60 > 0 || dNb > 0) {
        entry.files.push({ id, add, del, d14, d30, d60, dNb });
      }
    }

    if (entry.files.length === 0) stats.invisible++;
    stats.cus++;
    cus.push(entry);
  }

  // --- streaming parser ---------------------------------------------------
  const range = snapRev === null ? endRev : `${snapRev}..${endRev}`;
  const args = [
    "log",
    range,
    "--first-parent",
    "--diff-merges=first-parent",
    "--reverse",
    "-M50%",
    "-w",
    "--unified=0",
    "--no-color",
    "-p",
    // %x00 expands to NUL in git's output; a literal NUL in argv is rejected
    // by Node's spawn.
    "--format=%x00CU%x00%H%x00CU%x00%ct%x00CU%x00%aN%x00CU%x00%aE%x00CU%x00%s%x00CU%x00",
    "--",
    ...INCLUDE_PATHSPECS,
    ...EXCLUDED_PATHSPECS,
  ];

  let current = null;
  let section = null;
  let hunk = null;

  function finishSection() {
    if (section !== null && current !== null) current.sections.push(section);
    section = null;
    hunk = null;
  }

  function feed(line) {
    if (line.startsWith(MARK)) {
      finishSection();
      if (current !== null) applyCU(current);
      const parts = line.split("\x00");
      current = {
        sha: parts[2],
        t: Number(parts[4]),
        authorName: parts[6],
        authorEmail: parts[8],
        subject: parts[10] ?? "",
        sections: [],
      };
      return;
    }
    if (current === null) return;
    if (line.startsWith("diff --git ")) {
      finishSection();
      section = {
        oldPath: null,
        newPath: null,
        isNew: false,
        isDelete: false,
        isBinary: false,
        renamed: false,
        hunks: [],
      };
      const m = line.match(/^diff --git "?a\/(.*?)"? "?b\/(.*?)"?$/);
      if (m !== null) {
        section.oldPath = m[1];
        section.newPath = m[2];
      }
      return;
    }
    if (section === null) return;

    // Inside a hunk, ONLY a new hunk header or payload lines are valid —
    // header keywords must not be matched there (a deleted source line
    // `-- x` renders as `--- x` and would otherwise be taken for a file
    // header, desynchronising the whole stream).
    const hm = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hm !== null) {
      hunk = {
        oldStart: Number(hm[1]),
        oldCount: hm[2] === undefined ? 1 : Number(hm[2]),
        newStart: Number(hm[3]),
        newCount: hm[4] === undefined ? 1 : Number(hm[4]),
        blanks: [],
        delNonBlank: 0,
        // Streaming value-only tracking: within a hunk git emits all '-'
        // lines, then all '+' lines. Deletions are collected normalized;
        // each addition must match the deletion at its index, so a
        // structural change kills the hunk in O(1) memory.
        vDel: [],
        vAdds: 0,
        vLive: true,
      };
      section.hunks.push(hunk);
      return;
    }
    if (hunk !== null) {
      if (line.startsWith("+")) {
        const body = line.slice(1);
        hunk.blanks.push(isBlankLine(body));
        if (hunk.vLive) {
          if (
            hunk.vAdds >= hunk.vDel.length ||
            normalizeLineValues(body) !== hunk.vDel[hunk.vAdds]
          ) {
            hunk.vLive = false;
            hunk.vDel = [];
          } else hunk.vAdds++;
        }
      } else if (line.startsWith("-")) {
        const body = line.slice(1);
        if (!isBlankLine(body)) hunk.delNonBlank++;
        if (hunk.vLive) {
          if (hunk.vAdds > 0 || hunk.vDel.length >= VALUE_ONLY_MAX_LINES) {
            hunk.vLive = false;
            hunk.vDel = [];
          } else hunk.vDel.push(normalizeLineValues(body));
        }
      }
      return;
    }

    if (line.startsWith("Binary files ") || line === "GIT binary patch") {
      section.isBinary = true;
    } else if (line.startsWith("rename from ")) {
      section.renamed = true;
      section.oldPath = unquote(line.slice("rename from ".length));
    } else if (line.startsWith("rename to ")) {
      section.newPath = unquote(line.slice("rename to ".length));
    } else if (line.startsWith("new file mode")) {
      section.isNew = true;
    } else if (line.startsWith("deleted file mode")) {
      section.isDelete = true;
    } else if (line.startsWith("--- ") && !line.startsWith("--- /dev/null")) {
      section.oldPath = stripA(line.slice(4));
    } else if (line.startsWith("+++ ") && !line.startsWith("+++ /dev/null")) {
      section.newPath = stripB(line.slice(4));
    }
  }

  await new Promise((resolvePromise, reject) => {
    const child = spawn("git", args, { cwd: cloneDir });
    const dec = new StringDecoder("utf8");
    let rest = "";
    child.stdout.on("data", (chunk) => {
      rest += dec.write(chunk);
      let nl;
      let from = 0;
      while ((nl = rest.indexOf("\n", from)) !== -1) {
        feed(rest.slice(from, nl));
        from = nl + 1;
      }
      rest = rest.slice(from);
    });
    child.stderr.on("data", () => {});
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`git log exit ${code}`));
        return;
      }
      rest += dec.end();
      if (rest !== "") feed(rest);
      finishSection();
      if (current !== null) applyCU(current);
      takeSnapshotsUpTo(endSec);
      resolvePromise();
    });
    child.on("error", reject);
  });

  const revertTargets = {};
  for (const sha of revertShas) {
    try {
      const body = await git(cloneDir, ["show", "-s", "--format=%B", sha]);
      const m = body.match(REVERT_BODY);
      if (m !== null) revertTargets[sha] = m[1];
    } catch {
      // unresolved — Stage 2 falls back to the revert CU's own files
    }
  }

  return {
    meta: { startISO, endISO, headRev, endRev, snapRev, stats },
    files: files.map((f) => ({
      id: f.id,
      birthT: f.birthT,
      deadT: f.deadT,
      pathHistory: f.pathHistory,
    })),
    cus,
    revertTargets,
    snapshots: Object.fromEntries(
      [...snapshots].map(([iso, snap]) => [
        iso,
        Object.fromEntries(
          [...snap].map(([id, v]) => [id, [v.path, v.lines, v.nonBlank]]),
        ),
      ]),
    ),
  };
}

/** Path of a file at a given time, from its recorded history (null = not yet born). */
export function pathAt(file, sec) {
  let path = null;
  for (const h of file.pathHistory) {
    if (h.t <= sec) path = h.path;
    else break;
  }
  return path;
}
