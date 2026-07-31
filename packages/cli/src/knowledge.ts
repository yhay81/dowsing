import { METRICS_URL } from "./core/index.js";
import type { DowsingReport } from "./core/index.js";
import { Table } from "console-table-printer";
import pc from "picocolors";
import { analyzeToReport, type CommonOptions } from "./analyze.js";

/**
 * 社会的分析と Code Health の表示（docs/04-metrics.md §E/§F）。
 *
 * 表示原則: スコアは必ず内訳とともに出す。
 * CodeScene のブラックボックスに対する差別化なので、
 * 「なぜその値か」を追えない表示にはしない。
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
      pc.yellow("git 履歴がないため ownership / bus factor を計算できません"),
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

  console.log(pc.bold("\n■ Bus factor（パッケージ単位・危険な順）"));
  console.log(
    pc.dim(
      "何人が抜けるとそのパッケージの知識が失われるか。Avelino et al. の DOA + 貪欲法（docs/02-foundations.md §4.3）",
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

  console.log(pc.bold("\n■ 貢献者（追加行数順）"));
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

  // off-boarding シミュレーション: 主要開発者が抜けたときの影響
  const topAuthor = report.authors[0];
  if (topAuthor !== undefined) {
    const atRisk = withBus.filter(
      (p) =>
        p.busFactor !== null &&
        p.busFactor.busFactor <= 1 &&
        p.busFactor.keyDevelopers[0]?.email === topAuthor.email,
    );
    if (atRisk.length > 0) {
      console.log(pc.bold(`\n■ もし ${topAuthor.name} が抜けたら`));
      console.log(
        `  ${atRisk.length} パッケージが著者不在になります: ${atRisk
          .slice(0, 5)
          .map((p) => p.package)
          .join(", ")}`,
      );
    }
  }

  console.log(
    pc.dim(
      "\n※ .mailmap による同一人物の統合と bot 除外を前提にしています（docs/09-pitfalls.md #6/#7）",
    ),
  );
  console.log(
    pc.dim(
      "※ 個人の評価に使わないでください。チームのリスク把握のための指標です。",
    ),
  );
}

export interface HealthCommandOptions extends CommonOptions {
  top?: string;
  file?: string;
}

const SMELL_LABEL: Record<string, string> = {
  "complex-method": "複雑な関数",
  "high-cognitive-complexity": "認知的複雑度が高い",
  "large-file": "ファイルが大きい",
  "many-arguments": "引数が多い",
};

/** 1 ファイルの health を内訳付きで表示する（分解可能性の実証） */
function printFileHealthDetail(file: DowsingReport["files"][number]): void {
  console.log(`\n${pc.bold(pc.cyan(file.path))}`);
  console.log(
    `  health: ${pc.bold(file.health.score.toFixed(1))} / 10` +
      pc.dim(
        `（LoC のみのベースライン: ${file.health.locBaselineScore.toFixed(1)}）`,
      ),
  );
  if (file.health.smells.length === 0) {
    console.log(pc.dim("  smell なし"));
    return;
  }
  console.log(pc.dim("  10.0 からの減点内訳:"));
  for (const smell of file.health.smells) {
    console.log(
      `    ${pc.red(`-${smell.penalty.toFixed(2)}`)} ${SMELL_LABEL[smell.kind] ?? smell.kind}` +
        pc.dim(
          ` (${smell.value} > 閾値 ${smell.threshold}, severity ${smell.severity.toFixed(2)})`,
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

  // 特定ファイルの詳細
  if (opts.file !== undefined) {
    const target = report.files.find((f) => f.path === opts.file);
    if (target === undefined) {
      console.error(pc.yellow(`ファイルが見つかりません: ${opts.file}`));
      return;
    }
    printFileHealthDetail(target);
    return;
  }

  console.log(pc.bold("\n■ Code Health（パッケージ単位・低い順）"));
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

  console.log(pc.bold("\n■ 最も health が低いファイル"));
  const worst = report.files
    .slice()
    .sort((a, b) => a.health.score - b.health.score)
    .slice(0, Math.min(5, top));
  for (const f of worst) printFileHealthDetail(f);

  const t = report.config.healthThresholds;
  if (t !== undefined) {
    console.log(
      pc.dim(
        `\n閾値: cyclomatic>${t.cyclomatic} / cognitive>${t.cognitive} / LoC>${t.fileLoc} / args>${t.arguments}`,
      ),
    );
  }
  console.log(
    pc.dim(
      `式: health = 10 − Σ(weight × severity)、下限 1.0。すべて公開・設定可: ${METRICS_URL}`,
    ),
  );
  console.log(
    pc.dim(
      "※ 閾値と重みは仮説です。LoC ベースラインとの差分を見て、リポジトリに合わせて校正してください。",
    ),
  );
}
