#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * agent-loop パイロットの実行環境を組み立てる(README の事前登録どおり)。
 * タスク × アームごとに、未来の ref を剥がしたクローンを作り、
 * 親コミット + 「相手ファイルを除いた実 diff」を WIP コミットとして置く。
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const runsDir = process.argv[2];
if (!runsDir) {
  console.error("usage: setup.mjs <runs-dir>");
  process.exit(2);
}

const tasks = JSON.parse(readFileSync(join(here, "tasks.json"), "utf8"));

const TREATMENT_CONFIG = `import { defineConfig } from "dowsing";

// agent-loop pilot: 採取時と同じ閾値(README の事前登録参照)
export default defineConfig({
  diff: { coChange: { minConfidence: 0.6, minShared: 5 } },
});
`;

function git(cwd, args, opts = {}) {
  return execFileSync("git", args, { cwd, encoding: "utf8", ...opts });
}

mkdirSync(runsDir, { recursive: true });
const manifest = [];

for (const task of tasks) {
  for (const arm of ["control", "treatment"]) {
    const dir = join(runsDir, `${task.id}-${arm}`);
    rmSync(dir, { recursive: true, force: true });
    // ref を持ち込まないクローン: fetch で親 SHA だけを取る
    mkdirSync(dir, { recursive: true });
    git(dir, ["init", "-q", "-b", "work"]);
    git(dir, ["fetch", "-q", "--no-tags", repoRoot, task.parent]);
    git(dir, ["checkout", "-q", "FETCH_HEAD"]);
    git(dir, ["checkout", "-q", "-b", "work"]);
    git(dir, ["config", "user.name", "Pilot Agent"]);
    git(dir, ["config", "user.email", "pilot@example.invalid"]);

    // 実コミットの変更を「相手ファイルを除いて」適用する。
    // 追加/変更は checkout で後状態を取り、削除は rm で再現する
    git(dir, ["fetch", "-q", "--no-tags", repoRoot, task.sha]);
    const status = git(dir, [
      "diff",
      "--name-status",
      "-z",
      "--no-renames",
      `${task.parent}`,
      `${task.sha}`,
    ]);
    const entries = status.split("\0").filter((s) => s !== "");
    for (let i = 0; i + 1 < entries.length; i += 2) {
      const kind = entries[i];
      const path = entries[i + 1];
      if (path === task.partner) continue;
      if (kind === "D") git(dir, ["rm", "-q", "--ignore-unmatch", path]);
      else git(dir, ["checkout", "-q", task.sha, "--", path]);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", `WIP: ${task.subject}`]);
    // 未来へ向かう ref を残さない(FETCH_HEAD を消す)
    rmSync(join(dir, ".git", "FETCH_HEAD"), { force: true });

    if (arm === "treatment") {
      writeFileSync(join(dir, "dowsing.config.ts"), TREATMENT_CONFIG);
    }
    const wip = git(dir, ["rev-parse", "HEAD"]).trim();
    manifest.push({ id: task.id, arm, dir, parent: task.parent, wip });
  }
}

writeFileSync(
  join(runsDir, "manifest.json"),
  `${JSON.stringify(manifest, null, 1)}\n`,
);
console.log(`${manifest.length} run dirs ready under ${runsDir}`);
