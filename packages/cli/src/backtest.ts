import pc from "picocolors";
import {
  collectGitHistory,
  runBacktest,
  type BacktestResult,
} from "./core/index.js";
import { resolveConfig, type CommonOptions } from "./analyze.js";

/**
 * `dowsing backtest` — co-change 警告を有効化する前に、**このリポジトリで**
 * 効くのかを測る。8 リポジトリ研究の中央値は不合格（比 1.26、docs/12）だが
 * 異質性は大きく（0.68〜3.45 倍）、答えはリポジトリごとに違う。
 * 「測ってから使う」を機能にする。
 */

export interface BacktestCommandOptions extends CommonOptions {
  cwd?: string;
  replay?: string;
  followUp?: string;
  minConfidence?: string;
  minShared?: string;
}

export async function runBacktestCommand(
  dir: string,
  opts: BacktestCommandOptions,
): Promise<void> {
  const json = opts.json ?? false;
  const config = await resolveConfig(dir, opts, json);

  const windowRaw = opts.window ?? config.window;
  const windowCommits =
    windowRaw === undefined ? 1000 : Number(windowRaw) || 1000;
  const replayCommits =
    opts.replay === undefined ? 1000 : Number(opts.replay) || 1000;
  const followUp =
    opts.followUp === undefined ? 20 : Number(opts.followUp) || 20;

  const coChange = { ...config.diff?.coChange };
  if (opts.minConfidence !== undefined)
    coChange.minConfidence = Number(opts.minConfidence);
  if (opts.minShared !== undefined) coChange.minShared = Number(opts.minShared);

  if (!json) console.error(pc.dim("  reading history…"));
  const history = await collectGitHistory(dir, {
    maxCommits: windowCommits + replayCommits + followUp,
    ...(opts.since !== undefined ? { since: opts.since } : {}),
    ...(opts.until !== undefined ? { until: opts.until } : {}),
  });
  if (history.shallow && !json) {
    console.error(
      pc.yellow(
        "  ⚠ shallow clone — the replay sees a truncated history; numbers are not usable",
      ),
    );
  }

  const result = runBacktest([...history.commits].reverse(), {
    followUp,
    windowCommits,
    replayCommits,
    coChange,
    ...(config.diff?.ignoreCoChangePairs !== undefined
      ? { ignorePairs: config.diff.ignoreCoChangePairs }
      : {}),
  });

  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  printBacktest(result, followUp);
}

const STUDY_MEDIAN_RATIO = 1.26;

function fmt(x: number | null, digits = 2): string {
  return x === null ? "—" : x.toFixed(digits);
}

function printBacktest(result: BacktestResult, followUp: number): void {
  console.log(
    pc.bold("\nco-change warning backtest — this repository's own history"),
  );
  console.log(
    pc.dim(
      `  replayed ${String(result.replayed)} of ${String(result.totalCommits)} change units, follow-up ${String(followUp)} CUs`,
    ),
  );
  console.log(
    `  fire points ${String(result.firePoints)} → corrective partner edit: ${String(result.hits)}` +
      `  (precision ${fmt(result.precision)})`,
  );
  console.log(
    `  matched controls ${String(result.controlPoints)} → ${String(result.controlHits)}` +
      `  (control ${fmt(result.controlPrecision)})`,
  );
  console.log(
    `  ratio ${pc.bold(fmt(result.ratio))}  ·  warnings/CU ${fmt(result.warningsPerCU, 3)}`,
  );
  console.log(
    pc.dim(
      `  reference: the pre-registered 8-repo study failed its bar at a median ratio of ${String(STUDY_MEDIAN_RATIO)} (docs/12)`,
    ),
  );

  if (result.verdict === "insufficient") {
    console.log(
      pc.yellow(
        `\n→ fewer than 20 fire points — not enough history to say anything about this repository.`,
      ),
    );
  } else if (result.verdict === "strong") {
    console.log(
      pc.green(
        `\n→ on THIS repository the signal clears the study's per-repo bar (ratio ≥ 2, precision ≥ 0.4).` +
          ` Opting in via --co-change or diff.coChange looks worthwhile.`,
      ),
    );
  } else {
    console.log(
      pc.yellow(
        `\n→ on THIS repository the signal does not clear the study's bar.` +
          ` The warnings would mostly be noise here; enabling them is not recommended.`,
      ),
    );
  }
  console.log(
    pc.dim(
      "  This is a heuristic verdict from your own history, not a guarantee —" +
        " a warning is always a question, never proof of a missed edit.",
    ),
  );
}
