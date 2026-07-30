import { buildReport } from "@yacs/core";
import { Table } from "console-table-printer";
import pc from "picocolors";

export interface AnalyzeOptions {
  json: boolean;
}

export async function runAnalyze(
  dir: string,
  opts: AnalyzeOptions,
): Promise<void> {
  const report = await buildReport(dir, { toolVersion: "0.0.0" });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const { workspace } = report;
  const tools = [
    workspace.tools.turborepo ? "Turborepo" : null,
    workspace.tools.nx ? "Nx" : null,
  ].filter((t): t is string => t !== null);

  console.log(
    `${pc.bold("yacs")} — workspace: ${pc.cyan(workspace.manager)}` +
      (tools.length > 0 ? ` (${tools.join(", ")})` : ""),
  );
  console.log(pc.dim(report.meta.repoRoot));
  console.log(`packages: ${pc.bold(String(workspace.packages.length))}`);

  const table = new Table({
    columns: [
      { name: "name", alignment: "left" },
      { name: "path", alignment: "left" },
      { name: "version", alignment: "left" },
      { name: "ts", alignment: "center" },
      { name: "private", alignment: "center" },
    ],
  });
  for (const p of workspace.packages) {
    table.addRow({
      name: p.name,
      path: p.relDir,
      version: p.version ?? "-",
      ts: p.hasTsconfig ? "✓" : "-",
      private: p.private ? "✓" : "-",
    });
  }
  table.printTable();
  console.log(
    pc.dim(
      "hotspot / coupling / fix は今後のフェーズで実装される（docs/10-roadmap.md）",
    ),
  );
}
