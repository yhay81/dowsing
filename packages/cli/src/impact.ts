import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { Table } from "console-table-printer";
import pc from "picocolors";
import {
  buildFileGraph,
  computeSymbolImpacts,
  discoverWorkspace,
  dowsingReportSchema,
  OUTPUT_DIR,
  scanWorkspaceFiles,
  type DowsingReport,
  type FileGraphEntry,
  type FileImpact,
} from "./core/index.js";

/**
 * `dowsing impact <file...>` — 編集直前の一枚。
 *
 * 「このファイルを変えるなら、どの export が到達範囲を運んでいるか」に
 * シンボル単位で答える。エージェント（や人間）が編集を始める前に読む
 * 判断材料であり、TS の module 構文を読むからこそ出せる分解
 * （docs/04-metrics.md §B-3。言語非依存のツールには原理的に計算できない）。
 *
 * これは**条件付きの露出**の観測であって予測ではない。「到達が大きい =
 * 将来問題になる」という主張は自前の検証で否定済み（同 §B-3 の負の結果）。
 * 出力は「変えるならこれだけのものが動く」以上のことを言わない。
 */

const execFileAsync = promisify(execFile);

export interface ImpactCommandOptions {
  cwd?: string;
  json?: boolean;
  /** 人間向けテーブルの export 行数上限（既定 20。JSON は常に全件） */
  top?: string;
}

interface CoChangePartner {
  partner: string;
  shared: number;
  confidence: number;
}

interface CoChangeContext {
  /** report の生成時刻（この文脈は analyze 時点のスナップショット） */
  asOf: string;
  partners: CoChangePartner[];
}

interface TargetImpact extends FileImpact {
  graph: FileGraphEntry | null;
  coChange: CoChangeContext | null;
}

/** analyze 済みの report があれば読む。無い・壊れているは正常（文脈が減るだけ） */
async function readExistingReport(dir: string): Promise<DowsingReport | null> {
  try {
    const raw = await readFile(
      resolve(dir, join(OUTPUT_DIR, "dowsing.json")),
      "utf8",
    );
    const parsed = dowsingReportSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function coChangeFor(
  report: DowsingReport | null,
  target: string,
  isPresent: (path: string) => boolean,
): CoChangeContext | null {
  if (report?.coupling === null || report === null) return null;
  const partners: CoChangePartner[] = [];
  for (const pair of report.coupling.files) {
    const isA = pair.a === target;
    const isB = pair.b === target;
    if (!isA && !isB) continue;
    const partner = isA ? pair.b : pair.a;
    // 履歴には削除済みファイルとのペアが残る。もう存在しない相手を
    // 「一緒に変わる」と出さない（diff の警告と同じ教訓）。存在判定は
    // 作業ツリー基準 — 相手は .md や設定ファイルでもよく、TS 走査対象に
    // 限定すると実在するパートナーを黙って落とす
    if (!isPresent(partner)) continue;
    partners.push({
      partner,
      shared: pair.shared,
      confidence: isA ? pair.confidenceAtoB : pair.confidenceBtoA,
    });
  }
  if (partners.length === 0) return null;
  partners.sort((a, b) => b.confidence - a.confidence || b.shared - a.shared);
  return {
    asOf: report.meta.generatedAt,
    partners: partners.slice(0, 5),
  };
}

export async function runImpact(
  inputs: string[],
  opts: ImpactCommandOptions,
): Promise<void> {
  const dir = opts.cwd ?? ".";
  const json = opts.json ?? false;
  const top = Number.parseInt(opts.top ?? "20", 10) || 20;
  const workspace = await discoverWorkspace(dir);

  // サブディレクトリから実行するとワークスペース探索がそこで止まり、
  // 参照者の一部が視界の外に落ちる。黙って小さい数字を出さず警告する
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["rev-parse", "--show-toplevel"],
      { cwd: dir },
    );
    const gitRoot = stdout.trim();
    if (gitRoot !== "" && resolve(gitRoot) !== resolve(workspace.root)) {
      console.error(
        pc.yellow(
          `  ⚠ scanning ${workspace.root} but the git repository root is ${gitRoot} —` +
            ` importers outside the scanned tree are invisible. Run from the repository root for the full picture.`,
        ),
      );
    }
  } catch {
    // git がない・リポジトリ外は正常（構造解析に git は不要）
  }

  // 入力パスをリポジトリルート相対（posix）へ正規化する。
  // ルート自身などパスが空になる入力は、元の表記のまま unknown として報告する
  const targets = inputs.map((input) => {
    const abs = isAbsolute(input) ? input : resolve(dir, input);
    const rel = relative(workspace.root, abs).split(sep).join("/");
    return rel === "" ? input : rel;
  });

  const files = await scanWorkspaceFiles(workspace);
  const symbolGraph = computeSymbolImpacts(workspace, files, targets);
  const fileGraph = buildFileGraph(workspace, files);
  const report = await readExistingReport(dir);

  const isPresent = (path: string): boolean =>
    existsSync(resolve(workspace.root, path));
  const results: TargetImpact[] = symbolGraph.impacts.map((impact) => ({
    ...impact,
    graph: fileGraph.perFile.get(impact.path) ?? null,
    coChange: coChangeFor(report, impact.path, isPresent),
  }));

  // 全対象が不明なら失敗として返す（タイポした CI がすり抜けないように）
  if (results.length === 0) process.exitCode = 1;

  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          targets: results,
          unknownTargets: symbolGraph.unknownTargets,
          diagnostics: {
            scannedFiles: files.length,
            unresolvedImports: fileGraph.unresolvedImports,
            externalImports: fileGraph.externalImports,
          },
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  for (const unknown of symbolGraph.unknownTargets) {
    console.error(
      pc.yellow(
        `  not a scanned TypeScript file: ${unknown} (moved? excluded? outside the workspace?)`,
      ),
    );
  }

  for (const impact of results) {
    const g = impact.graph;
    console.log(
      pc.bold(
        `\n${impact.path}${impact.package === null ? "" : pc.dim(` (${impact.package})`)}`,
      ),
    );
    if (g !== null) {
      console.log(
        pc.dim(
          `  file blast radius: ${String(g.dependents)} direct dependents` +
            ` (${String(g.typeOnlyDependents)} type-only), ${String(g.transitiveDependents)} transitive`,
        ),
      );
    }

    if (impact.exports.length === 0) {
      console.log(
        pc.dim(
          "  no ESM exports detected (script, side-effect module, or `export =` assignment)",
        ),
      );
    } else {
      const table = new Table({
        columns: [
          { name: "export", alignment: "left" },
          { name: "kind", alignment: "left" },
          { name: "importers", alignment: "right" },
          { name: "type-only", alignment: "right" },
          { name: "re-exported by", alignment: "right" },
        ],
      });
      for (const e of impact.exports.slice(0, top)) {
        table.addRow(
          {
            export: e.name,
            kind: e.typeOnly ? "type" : "value",
            importers: e.importers,
            "type-only": e.typeOnlyImporters,
            "re-exported by": e.reExportedBy.length,
          },
          {
            color:
              e.importers > 0 && e.typeOnlyImporters < e.importers
                ? "yellow"
                : undefined,
          },
        );
      }
      table.printTable();
      if (impact.exports.length > top) {
        console.log(
          pc.dim(
            `  … and ${String(impact.exports.length - top)} more exports (--top <n> or --json for all)`,
          ),
        );
      }
    }

    if (impact.namespaceImporters > 0) {
      console.log(
        pc.yellow(
          `  ⚠ ${String(impact.namespaceImporters)} file(s) import this via \`import * as ns\` — any export may be referenced`,
        ),
      );
    }
    if (impact.starReExporters.length > 0) {
      console.log(
        pc.dim(
          `  re-exported wholesale (export *) by: ${impact.starReExporters.join(", ")} — reach continues through them`,
        ),
      );
    }
    if (impact.unreferencedExports.length > 0) {
      const shown = impact.unreferencedExports.slice(0, 10);
      const rest = impact.unreferencedExports.length - shown.length;
      console.log(
        pc.dim(
          `  no static importer found for: ${shown.join(", ")}` +
            (rest > 0 ? ` … and ${String(rest)} more (--json for all)` : "") +
            ` (aliases, dynamic imports, \`import x = require()\`, and external consumers are invisible here)`,
        ),
      );
    }

    if (impact.coChange !== null) {
      console.log(pc.bold("  🔗 usually changes together with:"));
      for (const p of impact.coChange.partners) {
        console.log(
          `    ${p.partner}` +
            pc.dim(
              ` (${String(p.shared)} shared commits, ${String(Math.round(p.confidence * 100))}%)`,
            ),
        );
      }
      console.log(
        pc.dim(`    as of the last analyze (${impact.coChange.asOf})`),
      );
    }
  }

  if (report === null && results.length > 0) {
    console.log(
      pc.dim(
        "\n  (run `dowsing analyze` first to add co-change context from git history)",
      ),
    );
  }
  console.log(
    pc.dim(
      `\n  static resolution: ${String(fileGraph.unresolvedImports)} unresolved imports repo-wide` +
        ` (tsconfig path aliases, dynamic imports, and \`import x = require()\` are not followed)`,
    ),
  );
}
