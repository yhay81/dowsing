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

/** 長いパスを見やすく切り詰める（先頭ディレクトリと末尾を残す） */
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
      `結合度 ${Math.round(result.degree * 100)}% — ${result.sharedCommits} 回同時に変更` +
        `（それぞれ ${result.revisionsA} / ${result.revisionsB} リビジョン）`,
    ),
  );

  if (result.sharedCommits === 0) {
    console.log(
      pc.yellow(
        "\n共変更が見つかりません。対象名（パッケージ名 / パス）と --since を確認してください。",
      ),
    );
    return;
  }

  console.log(pc.bold("\n■ 最も一緒に変わるファイルの組"));
  if (result.filePairs.length === 0) {
    console.log(pc.dim("  （組は検出されませんでした）"));
  } else {
    const pairTable = new Table({
      columns: [
        { name: "A", alignment: "left" },
        { name: "B", alignment: "left" },
        { name: "共変更", alignment: "right" },
      ],
    });
    for (const p of result.filePairs.slice(0, top)) {
      pairTable.addRow({
        A: shorten(p.fileA),
        B: shorten(p.fileB),
        共変更: p.shared,
      });
    }
    pairTable.printTable();
  }

  console.log(pc.bold("\n■ 共変更に関与したファイル"));
  const involvement = new Table({
    columns: [
      { name: "側", alignment: "left" },
      { name: "file", alignment: "left" },
      { name: "commits", alignment: "right" },
    ],
  });
  for (const f of result.topFilesA.slice(0, Math.ceil(top / 2))) {
    involvement.addRow({
      側: "A",
      file: shorten(f.path, 60),
      commits: f.commits,
    });
  }
  for (const f of result.topFilesB.slice(0, Math.ceil(top / 2))) {
    involvement.addRow({
      側: "B",
      file: shorten(f.path, 60),
      commits: f.commits,
    });
  }
  involvement.printTable();

  console.log(pc.bold("\n■ 代表コミット（新しい順）"));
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
      "\n共通のパターンが見えるか確認してください。" +
        "同じ変更が両側に手作業でコピーされているなら、抽出の候補です。",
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
