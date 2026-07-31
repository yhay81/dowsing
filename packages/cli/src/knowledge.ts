import { METRICS_URL } from "./core/index.js";
import type { DowsingReport } from "./core/index.js";
import { Table } from "console-table-printer";
import pc from "picocolors";
import { analyzeToReport, type CommonOptions } from "./analyze.js";

/**
 * Display for the social metrics and Code Health.
 *
 * Display rule: a score is never shown without its breakdown. Being auditable is
 * the whole point of the difference from a black-box score, so no output should
 * leave "why is it this value?" unanswerable.
 */

export interface KnowledgeCommandOptions extends CommonOptions {
  top?: string;
}

function shortEmail(email: string): string {
  const at = email.indexOf("@");
  return at === -1 ? email : email.slice(0, at);
}

export async function runKnowledge(
  dir: string,
  opts: KnowledgeCommandOptions,
): Promise<void> {
  const json = opts.json ?? false;
  const report = await analyzeToReport(dir, opts, json);
  const top = Number(opts.top ?? 15);

  if (report.meta.git === null) {
    console.error(
      pc.yellow(
        "No git history, so ownership and bus factor cannot be computed",
      ),
    );
    return;
  }

  const withBus = report.packages.filter((p) => p.busFactor !== null);

  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          authors: report.authors,
          packages: withBus.map((p) => ({
            package: p.package,
            busFactor: p.busFactor,
            files: p.files,
          })),
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  console.log(pc.bold("\n■ Bus factor (per package, most at risk first)"));
  console.log(
    pc.dim(
      "How many people would have to leave before the knowledge of a package is lost. DOA (Avelino et al.) plus a greedy selection.",
    ),
  );
  const busTable = new Table({
    columns: [
      { name: "package", alignment: "left" },
      { name: "bus", alignment: "right" },
      { name: "files", alignment: "right" },
      { name: "key developers", alignment: "left" },
    ],
  });
  for (const pkg of withBus.slice(0, top)) {
    const bus = pkg.busFactor;
    if (bus === null) continue;
    busTable.addRow(
      {
        package: pkg.package,
        bus: bus.busFactor,
        files: bus.files,
        "key developers": bus.keyDevelopers
          .slice(0, 3)
          .map((d) => `${shortEmail(d.email)}(${d.ownedFiles})`)
          .join(", "),
      },
      {
        color:
          bus.busFactor <= 1
            ? "red"
            : bus.busFactor === 2
              ? "yellow"
              : undefined,
      },
    );
  }
  busTable.printTable();

  console.log(pc.bold("\n■ Contributors (by lines added)"));
  const authorTable = new Table({
    columns: [
      { name: "author", alignment: "left" },
      { name: "commits", alignment: "right" },
      { name: "added", alignment: "right" },
      { name: "owned files", alignment: "right" },
    ],
  });
  for (const a of report.authors.slice(0, top)) {
    authorTable.addRow({
      author: a.name,
      commits: a.commits,
      added: a.addedLines,
      "owned files": a.ownedFiles,
    });
  }
  authorTable.printTable();

  // Off-boarding simulation: what happens if the main developer leaves
  const topAuthor = report.authors[0];
  if (topAuthor !== undefined) {
    const atRisk = withBus.filter(
      (p) =>
        p.busFactor !== null &&
        p.busFactor.busFactor <= 1 &&
        p.busFactor.keyDevelopers[0]?.email === topAuthor.email,
    );
    if (atRisk.length > 0) {
      console.log(pc.bold(`\n■ If ${topAuthor.name} left`));
      console.log(
        `  ${atRisk.length} packages would be left without an author: ${atRisk
          .slice(0, 5)
          .map((p) => p.package)
          .join(", ")}`,
      );
    }
  }

  console.log(
    pc.dim(
      "\nNote: assumes identities are merged via .mailmap and bot commits are excluded.",
    ),
  );
  console.log(
    pc.dim(
      "Note: do not use this to evaluate individuals. It is a measure of team risk.",
    ),
  );
}

export interface HealthCommandOptions extends CommonOptions {
  top?: string;
  file?: string;
}

const SMELL_LABEL: Record<string, string> = {
  "complex-method": "complex function",
  "high-cognitive-complexity": "high cognitive complexity",
  "large-file": "large file",
  "many-arguments": "many arguments",
};

/** Show one file's health with its full breakdown — the point being that it decomposes. */
function printFileHealthDetail(file: DowsingReport["files"][number]): void {
  console.log(`\n${pc.bold(pc.cyan(file.path))}`);
  console.log(
    `  health: ${pc.bold(file.health.score.toFixed(1))} / 10` +
      pc.dim(`(LoC-only baseline: ${file.health.locBaselineScore.toFixed(1)})`),
  );
  if (file.health.smells.length === 0) {
    console.log(pc.dim("  no smells"));
    return;
  }
  console.log(pc.dim("  deductions from 10.0:"));
  for (const smell of file.health.smells) {
    console.log(
      `    ${pc.red(`-${smell.penalty.toFixed(2)}`)} ${SMELL_LABEL[smell.kind] ?? smell.kind}` +
        pc.dim(
          ` (${smell.value} > threshold ${smell.threshold}, severity ${smell.severity.toFixed(2)})`,
        ),
    );
    console.log(pc.dim(`         ${smell.explanation}`));
    for (const loc of smell.locations.slice(0, 3)) {
      console.log(pc.dim(`         → ${loc}`));
    }
  }
}

export async function runHealth(
  dir: string,
  opts: HealthCommandOptions,
): Promise<void> {
  const json = opts.json ?? false;
  const report = await analyzeToReport(dir, opts, json);
  const top = Number(opts.top ?? 10);

  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          config: report.config,
          packages: report.packages.map((p) => ({
            package: p.package,
            health: p.health,
          })),
          files: report.files
            .slice()
            .sort((a, b) => a.health.score - b.health.score)
            .slice(0, top)
            .map((f) => ({ path: f.path, health: f.health })),
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  // Detail for a single file
  if (opts.file !== undefined) {
    const target = report.files.find((f) => f.path === opts.file);
    if (target === undefined) {
      console.error(pc.yellow(`File not found: ${opts.file}`));
      return;
    }
    printFileHealthDetail(target);
    return;
  }

  console.log(pc.bold("\n■ Code Health (per package, lowest first)"));
  const pkgTable = new Table({
    columns: [
      { name: "package", alignment: "left" },
      { name: "health", alignment: "right" },
      { name: "files", alignment: "right" },
      { name: "LoC", alignment: "right" },
    ],
  });
  for (const p of report.packages
    .filter((p) => p.health !== null)
    .sort((a, b) => (a.health ?? 10) - (b.health ?? 10))
    .slice(0, top)) {
    pkgTable.addRow(
      {
        package: p.package,
        health: (p.health ?? 10).toFixed(1),
        files: p.files,
        LoC: p.loc,
      },
      {
        color:
          (p.health ?? 10) < 4
            ? "red"
            : (p.health ?? 10) < 7
              ? "yellow"
              : undefined,
      },
    );
  }
  pkgTable.printTable();

  console.log(pc.bold("\n■ Files with the lowest health"));
  const worst = report.files
    .slice()
    .sort((a, b) => a.health.score - b.health.score)
    .slice(0, Math.min(5, top));
  for (const f of worst) printFileHealthDetail(f);

  const t = report.config.healthThresholds;
  if (t !== undefined) {
    console.log(
      pc.dim(
        `\nThresholds: cyclomatic>${t.cyclomatic} / cognitive>${t.cognitive} / LoC>${t.fileLoc} / args>${t.arguments}`,
      ),
    );
  }
  console.log(
    pc.dim(
      `Formula: health = 10 − Σ(weight × severity), floored at 1.0. All published and configurable: ${METRICS_URL}`,
    ),
  );
  console.log(
    pc.dim(
      "Note: thresholds and weights are hypotheses. Compare against the LoC baseline and calibrate them for your repository.",
    ),
  );
}
