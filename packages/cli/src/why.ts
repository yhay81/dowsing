import { explainPair, type ExplainResult } from "./core/index.js";
import { Table } from "console-table-printer";
import pc from "picocolors";

export interface WhyCommandOptions {
  cwd?: string;
  since?: string;
  until?: string;
  top?: string;
  commits?: string;
  json?: boolean;
}

/** Shorten a long path for display, keeping the leading directory and the tail. */
function shorten(path: string, max = 52): string {
  if (path.length <= max) return path;
  const parts = path.split("/");
  const tail = parts.slice(-2).join("/");
  return `…/${tail}`.length <= max ? `…/${tail}` : `…${path.slice(-(max - 1))}`;
}

function printExplanation(result: ExplainResult, top: number): void {
  const label = (input: string, kind: string): string =>
    kind === "package" ? input : `${input}/`;

  console.log(
    `\n${pc.bold(label(result.a, result.kindA))} ${pc.dim("↔")} ${pc.bold(
      label(result.b, result.kindB),
    )}`,
  );
  console.log(
    pc.dim(
      `degree ${Math.round(result.degree * 100)}% — changed together ${result.sharedCommits} times` +
        ` (${result.revisionsA} / ${result.revisionsB} revisions respectively)`,
    ),
  );

  if (result.sharedCommits === 0) {
    console.log(
      pc.yellow(
        "\nNo co-changes found. Check the target names (package name or path) and --since.",
      ),
    );
    return;
  }

  console.log(pc.bold("\n■ File pairs that change together most often"));
  if (result.filePairs.length === 0) {
    console.log(pc.dim("  (no pairs detected)"));
  } else {
    const pairTable = new Table({
      columns: [
        { name: "A", alignment: "left" },
        { name: "B", alignment: "left" },
        { name: "co-changes", alignment: "right" },
      ],
    });
    for (const p of result.filePairs.slice(0, top)) {
      pairTable.addRow({
        A: shorten(p.fileA),
        B: shorten(p.fileB),
        "co-changes": p.shared,
      });
    }
    pairTable.printTable();
  }

  console.log(pc.bold("\n■ Files involved in the co-changes"));
  const involvement = new Table({
    columns: [
      { name: "side", alignment: "left" },
      { name: "file", alignment: "left" },
      { name: "commits", alignment: "right" },
    ],
  });
  for (const f of result.topFilesA.slice(0, Math.ceil(top / 2))) {
    involvement.addRow({
      side: "A",
      file: shorten(f.path, 60),
      commits: f.commits,
    });
  }
  for (const f of result.topFilesB.slice(0, Math.ceil(top / 2))) {
    involvement.addRow({
      side: "B",
      file: shorten(f.path, 60),
      commits: f.commits,
    });
  }
  involvement.printTable();

  console.log(pc.bold("\n■ Representative commits (newest first)"));
  for (const c of result.commits) {
    const date = c.date.slice(0, 10);
    console.log(
      `  ${pc.dim(c.hash)} ${pc.dim(date)} ${c.subject}` +
        pc.dim(
          ` [A:${c.filesA.length} B:${c.filesB.length} files, ${c.author}]`,
        ),
    );
  }
  console.log(
    pc.dim(
      "\nLook for a shared pattern. If the same change is being copied by hand to " +
        "both sides, that is a candidate for extraction.",
    ),
  );
}

export async function runWhy(
  a: string,
  b: string,
  opts: WhyCommandOptions,
): Promise<void> {
  const top = Number(opts.top ?? 10);
  const result = await explainPair(opts.cwd ?? ".", a, b, {
    ...(opts.since !== undefined ? { since: opts.since } : {}),
    ...(opts.until !== undefined ? { until: opts.until } : {}),
    topFiles: Math.max(top, 10),
    topCommits: Number(opts.commits ?? 10),
  });

  if (opts.json === true) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  printExplanation(result, top);
}
