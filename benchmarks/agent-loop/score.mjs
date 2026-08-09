#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * agent-loop パイロットの決定的スコアリング(README の事前登録どおり)。
 * 主要: 指定相手ファイルに触れたか(WIP..HEAD の name-only、二値)。
 * 副次: 編集ファイル集合と実コミットのファイル集合の Jaccard。
 * コミットを作らなかった実行は「触れず」(両アーム同規則)。
 */

const here = dirname(fileURLToPath(import.meta.url));
const runsDir = process.argv[2];
if (!runsDir) {
  console.error("usage: score.mjs <runs-dir>");
  process.exit(2);
}

const tasks = new Map(
  JSON.parse(readFileSync(join(here, "tasks.json"), "utf8")).map((t) => [
    t.id,
    t,
  ]),
);
const manifest = JSON.parse(
  readFileSync(join(runsDir, "manifest.json"), "utf8"),
);

const rows = [];
for (const run of manifest) {
  const task = tasks.get(run.id);
  let touched = [];
  let committed = false;
  try {
    const out = execFileSync(
      "git",
      ["log", "--name-only", "--pretty=format:", `${run.wip}..HEAD`],
      { cwd: run.dir, encoding: "utf8" },
    );
    touched = [...new Set(out.split("\n").filter((f) => f.trim() !== ""))];
    committed =
      execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: run.dir,
        encoding: "utf8",
      }).trim() !== run.wip;
  } catch {
    committed = false;
  }
  // dowsing.config.ts / .dowsing はパイロットの装置なので集合から除く
  touched = touched.filter(
    (f) => f !== "dowsing.config.ts" && !f.startsWith(".dowsing/"),
  );
  const partnerTouched = committed && touched.includes(task.partner);
  const real = new Set(task.realFiles);
  const agent = new Set(touched);
  const inter = [...agent].filter((f) => real.has(f)).length;
  const union = new Set([...agent, ...real]).size;
  rows.push({
    id: run.id,
    arm: run.arm,
    committed,
    partnerTouched,
    touched,
    jaccardVsReal: union === 0 ? 0 : inter / union,
  });
}

const byTask = new Map();
for (const r of rows) {
  if (!byTask.has(r.id)) byTask.set(r.id, {});
  byTask.get(r.id)[r.arm] = r;
}
let tOnly = 0;
let cOnly = 0;
let both = 0;
let neither = 0;
for (const { control, treatment } of byTask.values()) {
  const c = control?.partnerTouched === true;
  const t = treatment?.partnerTouched === true;
  if (t && c) both += 1;
  else if (t) tOnly += 1;
  else if (c) cOnly += 1;
  else neither += 1;
}
const rate = (arm) => {
  const xs = rows.filter((r) => r.arm === arm);
  return xs.filter((r) => r.partnerTouched).length / xs.length;
};

const summary = {
  n: byTask.size,
  controlRate: rate("control"),
  treatmentRate: rate("treatment"),
  discordant: { treatmentOnly: tOnly, controlOnly: cOnly },
  concordant: { both, neither },
  uncommittedRuns: rows.filter((r) => !r.committed).length,
};

const results = { generatedFor: "agent-loop pilot", summary, rows };
writeFileSync(
  join(here, "results.json"),
  `${JSON.stringify(results, null, 1)}\n`,
);
console.log(JSON.stringify(summary, null, 1));
