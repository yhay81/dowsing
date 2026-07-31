import { METRICS_URL, READING_URL } from "../links.js";
import type { DowsingReport } from "../model/schema.js";

/**
 * SARIF 2.1.0 出力（GitHub Code Scanning 連携）。
 *
 * 何を「結果」として出すかは慎重に選ぶ。dowsing は静的解析リンタではないので、
 * 全 smell を警告として並べると数千件のノイズになり、
 * 「優先順位を付ける」という目的そのものを裏切る。
 * したがって **findings（複数指標が重なった箇所）と閾値超えのみ**を出力する。
 */

interface SarifLocation {
  physicalLocation: {
    artifactLocation: { uri: string };
    region?: { startLine: number };
  };
}

interface SarifResult {
  ruleId: string;
  level: "error" | "warning" | "note";
  message: { text: string };
  locations: SarifLocation[];
  properties?: Record<string, unknown>;
}

interface SarifRule {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  help: { text: string };
  /** SARIF ビューア（GitHub Code Scanning 等）がリンクとして出す。dowsing を知らない読者の入口になる */
  helpUri: string;
  defaultConfiguration: { level: "error" | "warning" | "note" };
  properties: { tags: string[] };
}

const RULES: Record<string, Omit<SarifRule, "id">> = {
  "dowsing/hotspot": {
    name: "Hotspot",
    shortDescription: { text: "頻繁に変更される複雑なコード" },
    fullDescription: {
      text: "変更頻度と複雑度の両方が高いファイル。技術的負債の投資対効果が最も高い箇所です。score = rank(変更頻度) × rank(複雑度)。",
    },
    help: {
      text: `式と閾値: ${METRICS_URL}。\`dowsing why\` で共変更の相手、\`dowsing health --file\` で複雑度の内訳を確認できます。`,
    },
    helpUri: METRICS_URL,
    defaultConfiguration: { level: "warning" },
    properties: { tags: ["maintainability", "technical-debt"] },
  },
  "dowsing/hidden-coupling": {
    name: "Hidden coupling",
    shortDescription: { text: "依存関係がないのに同時に変更されるパッケージ" },
    fullDescription: {
      text: "依存グラフに辺がないにもかかわらず繰り返し同時に変更されているパッケージ対。構造に現れない結合のため、片方だけ変更すると壊れる可能性があります。",
    },
    help: {
      text: `式と閾値: ${METRICS_URL}。\`dowsing why <a> <b>\` で実際に共変更しているファイルを特定できます。`,
    },
    helpUri: METRICS_URL,
    defaultConfiguration: { level: "warning" },
    properties: { tags: ["architecture", "coupling"] },
  },
  "dowsing/bus-factor": {
    name: "Bus factor",
    shortDescription: { text: "知識が特定の開発者に集中している" },
    fullDescription: {
      text: "そのパッケージの著者が実質 1 人以下で、担当者が離れると保守が困難になります。個人の評価ではなくチームのリスクとして扱ってください。",
    },
    help: {
      text: `式: ${METRICS_URL}（Avelino et al. の DOA + 貪欲法）。個人ではなくチームのリスクとして読んでください: ${READING_URL}`,
    },
    helpUri: READING_URL,
    defaultConfiguration: { level: "note" },
    properties: { tags: ["knowledge", "risk"] },
  },
  "dowsing/code-health": {
    name: "Code health",
    shortDescription: { text: "Code Health が低い" },
    fullDescription: {
      text: "検出された smell の重み付き合計でスコアを算出しています。式・閾値・重みはすべて公開されており、内訳から再現できます。",
    },
    help: {
      text: `式と重み: ${METRICS_URL}。\`dowsing health --file <path>\` で減点内訳を表示。`,
    },
    helpUri: METRICS_URL,
    defaultConfiguration: { level: "warning" },
    properties: { tags: ["maintainability"] },
  },
};

export interface SarifOptions {
  /** findings のうち severity がこれ以上のものを出力（既定 0.5） */
  minSeverity?: number;
  /** 出力する結果の上限（既定 100）。ノイズを避けるため絞る */
  limit?: number;
  toolVersion?: string;
}

/** finding の対象からファイルパスを推測する。パッケージ名なら null */
function locationFor(
  report: DowsingReport,
  target: string,
): SarifLocation | null {
  const file = report.files.find((f) => f.path === target);
  if (file !== undefined) {
    return {
      physicalLocation: { artifactLocation: { uri: file.path } },
    };
  }
  // パッケージ名なら、そのパッケージの代表ファイル（最も health が低い）を指す
  const pkg = report.workspace.packages.find((p) => p.name === target);
  if (pkg !== undefined) {
    const worst = report.files
      .filter((f) => f.package === target)
      .sort((a, b) => a.health.score - b.health.score)[0];
    const uri = worst?.path ?? `${pkg.relDir}/package.json`;
    return { physicalLocation: { artifactLocation: { uri } } };
  }
  return null;
}

const KIND_TO_RULE: Record<string, string> = {
  "hotspot-file": "dowsing/hotspot",
  "hotspot-package": "dowsing/hotspot",
  "hidden-coupling": "dowsing/hidden-coupling",
  "bus-factor": "dowsing/bus-factor",
  "unhealthy-package": "dowsing/code-health",
};

export function toSarif(
  report: DowsingReport,
  options: SarifOptions = {},
): unknown {
  const minSeverity = options.minSeverity ?? 0.5;
  const limit = options.limit ?? 100;

  const results: SarifResult[] = [];
  const usedRules = new Set<string>();

  for (const finding of report.findings) {
    if (finding.severity < minSeverity) continue;
    if (results.length >= limit) break;
    const ruleId = KIND_TO_RULE[finding.kind];
    if (ruleId === undefined) continue;

    const location = locationFor(report, finding.target);
    if (location === null) continue;
    usedRules.add(ruleId);

    results.push({
      ruleId,
      level:
        finding.severity >= 0.8
          ? "warning"
          : finding.severity >= 0.6
            ? "warning"
            : "note",
      message: { text: `${finding.target}: ${finding.summary}` },
      locations: [location],
      properties: {
        severity: Number(finding.severity.toFixed(3)),
        ...finding.evidence,
      },
    });
  }

  const rules: SarifRule[] = [...usedRules].map((id) => ({
    id,
    ...(RULES[id] ?? {
      name: id,
      shortDescription: { text: id },
      fullDescription: { text: id },
      help: { text: `式と閾値: ${METRICS_URL}` },
      helpUri: METRICS_URL,
      defaultConfiguration: { level: "note" as const },
      properties: { tags: [] },
    }),
  }));

  return {
    $schema:
      "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "dowsing",
            informationUri: "https://github.com/yhay81/dowsing",
            version: options.toolVersion ?? report.meta.toolVersion,
            rules,
          },
        },
        results,
        // 解析条件を残す（正直さ: 何を見た結果なのかを追える）
        properties: {
          complexityProxy: report.config.complexity,
          gitSince: report.meta.git?.since ?? null,
          commitCount: report.meta.git?.commitCount ?? 0,
          exclusions: report.meta.git?.exclusions ?? null,
          shallowClone: report.meta.git?.shallow ?? false,
        },
      },
    ],
  };
}
