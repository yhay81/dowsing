import {
  DATA_QUALITY_URL,
  DOCS_URL,
  METRICS_URL,
  type DowsingReport,
} from "./core/index.js";

/**
 * 自己完結の単一 HTML レポート（docs/10-roadmap.md Phase 2）。
 * 外部 CDN・ビルドツールに依存せず、データを埋め込んで配布可能にする。
 * SPA はバックログ（需要が実証されてから）。
 */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** </script> でレポートが壊れないようにエスケープする */
function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

const STYLE = `
:root{--bg:#0f1115;--panel:#171a21;--fg:#e6e8ee;--muted:#8b93a7;--line:#262b36;
--hot:#ff5f56;--warn:#ffbd2e;--ok:#27c93f;--accent:#6aa9ff}
@media(prefers-color-scheme:light){:root{--bg:#f7f8fa;--panel:#fff;--fg:#1a1d24;
--muted:#6b7280;--line:#e5e7eb;--accent:#2563eb}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);
font:14px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:32px 0 12px}
.sub{color:var(--muted);font-size:13px;margin-bottom:24px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-bottom:8px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px}
.card .n{font-size:22px;font-weight:600}.card .l{color:var(--muted);font-size:12px}
table{width:100%;border-collapse:collapse;background:var(--panel);
border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:13px}
th,td{padding:8px 12px;text-align:left;border-bottom:1px solid var(--line)}
th{color:var(--muted);font-weight:500;font-size:12px}
tr:last-child td{border-bottom:none}
td.num{text-align:right;font-variant-numeric:tabular-nums}
.bar{height:6px;background:var(--line);border-radius:3px;overflow:hidden;min-width:60px}
.bar>span{display:block;height:100%;background:var(--accent)}
.bar.hot>span{background:var(--hot)}
.tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:11px;border:1px solid var(--line)}
.tag.hidden{background:rgba(255,95,86,.15);color:var(--hot);border-color:transparent}
.tag.type-only{background:rgba(255,189,46,.15);color:var(--warn);border-color:transparent}
.finding{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--accent);
border-radius:8px;padding:10px 14px;margin-bottom:8px}
.finding.hidden-coupling{border-left-color:var(--hot)}
.finding .t{font-weight:600}.finding .s{color:var(--muted);font-size:12.5px}
.note{color:var(--muted);font-size:12px;margin-top:10px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
.score{display:inline-block;padding:1px 7px;border-radius:5px;font-weight:600;font-size:12px}
.score.ok{background:rgba(39,201,63,.15);color:var(--ok)}
.score.warn{background:rgba(255,189,46,.15);color:var(--warn)}
.score.bad{background:rgba(255,95,86,.15);color:var(--hot)}
.health-item{background:var(--panel);border:1px solid var(--line);border-radius:8px;
padding:12px 14px;margin-bottom:10px}
.health-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
.breakdown{color:var(--muted);font-size:12px;margin:6px 0 8px}
.smell{border-left:2px solid var(--line);padding-left:10px;margin-bottom:8px}
.penalty{color:var(--hot);font-weight:600;font-variant-numeric:tabular-nums;margin-right:6px}
.smell .detail{color:var(--muted);font-size:12px;margin-top:2px}
`;

export function renderHtmlReport(report: DowsingReport): string {
  const git = report.meta.git;
  const hidden =
    report.coupling?.packages.filter((p) => p.kind === "hidden") ?? [];
  const topFiles = report.files.filter((f) => f.hotspot.score > 0).slice(0, 25);
  const maxScore = topFiles[0]?.hotspot.score ?? 1;

  const findingsHtml = report.findings
    .slice(0, 10)
    .map(
      (f) => `<div class="finding ${escapeHtml(f.kind)}">
<div class="t">${escapeHtml(f.target)}</div>
<div class="s">${escapeHtml(f.summary)}</div></div>`,
    )
    .join("");

  const filesHtml = topFiles
    .map(
      (f, i) => `<tr>
<td class="num">${i + 1}</td>
<td><code>${escapeHtml(f.path)}</code></td>
<td><div class="bar ${f.hotspot.score > 0.5 ? "hot" : ""}"><span style="width:${(
        (f.hotspot.score / maxScore) *
        100
      ).toFixed(1)}%"></span></div></td>
<td class="num">${f.hotspot.score.toFixed(3)}</td>
<td class="num">${f.hotspot.components.changeFrequency}</td>
<td class="num">${f.loc}</td>
<td class="num">${f.churn?.authors ?? 0}</td>
<td>${escapeHtml(f.package ?? "-")}</td></tr>`,
    )
    .join("");

  const healthClass = (score: number): string =>
    score < 4 ? "bad" : score < 7 ? "warn" : "ok";

  const packagesHtml = report.packages
    .slice(0, 20)
    .map((p) => {
      const bus = p.busFactor;
      return `<tr>
<td>${escapeHtml(p.package)}</td>
<td class="num">${p.hotspotSum.toFixed(2)}</td>
<td class="num">${
        p.health === null
          ? "-"
          : `<span class="score ${healthClass(p.health)}">${p.health.toFixed(1)}</span>`
      }</td>
<td class="num">${
        bus === null
          ? "-"
          : `<span class="score ${bus.busFactor <= 1 ? "bad" : bus.busFactor === 2 ? "warn" : "ok"}">${bus.busFactor}</span>`
      }</td>
<td class="num">${p.files}</td>
<td class="num">${p.loc}</td>
<td class="num">${p.churnCommits}</td></tr>`;
    })
    .join("");

  // Code Health の内訳（分解可能性の実証 — CodeScene に対する差別化）
  const unhealthiest = report.files
    .filter((f) => f.health.smells.length > 0)
    .sort((a, b) => a.health.score - b.health.score)
    .slice(0, 10);
  const SMELL_LABEL: Record<string, string> = {
    "complex-method": "複雑な関数",
    "high-cognitive-complexity": "認知的複雑度が高い",
    "large-file": "ファイルが大きい",
    "many-arguments": "引数が多い",
  };
  const healthHtml = unhealthiest
    .map(
      (f) => `<div class="health-item">
<div class="health-head">
  <code>${escapeHtml(f.path)}</code>
  <span class="score ${healthClass(f.health.score)}">${f.health.score.toFixed(1)}</span>
</div>
<div class="breakdown">10.0 からの減点内訳（LoC のみのベースライン: ${f.health.locBaselineScore.toFixed(1)}）</div>
${f.health.smells
  .map(
    (s) => `<div class="smell">
  <span class="penalty">−${s.penalty.toFixed(2)}</span>
  <b>${escapeHtml(SMELL_LABEL[s.kind] ?? s.kind)}</b>
  <span class="detail">${s.value} &gt; 閾値 ${s.threshold}（severity ${s.severity.toFixed(2)}）</span>
  <div class="detail">${escapeHtml(s.explanation)}</div>
  ${s.locations
    .slice(0, 3)
    .map((l) => `<div class="detail">→ <code>${escapeHtml(l)}</code></div>`)
    .join("")}
</div>`,
  )
  .join("")}
</div>`,
    )
    .join("");

  const busRisk = report.packages
    .filter(
      (p) => p.busFactor !== null && p.busFactor.busFactor <= 1 && p.files >= 3,
    )
    .slice(0, 10);
  const busHtml = busRisk
    .map((p) => {
      const bus = p.busFactor;
      if (bus === null) return "";
      return `<tr>
<td>${escapeHtml(p.package)}</td>
<td class="num"><span class="score bad">${bus.busFactor}</span></td>
<td class="num">${bus.files}</td>
<td>${escapeHtml(
        bus.keyDevelopers
          .slice(0, 3)
          .map(
            (d) =>
              `${d.email.split("@")[0] ?? d.email} (${String(d.ownedFiles)})`,
          )
          .join(", "),
      )}</td></tr>`;
    })
    .join("");

  const couplingHtml = (report.coupling?.packages ?? [])
    .slice(0, 30)
    .map(
      (c) => `<tr>
<td>${escapeHtml(c.a)}</td>
<td>${escapeHtml(c.b)}</td>
<td><div class="bar ${c.kind === "hidden" ? "hot" : ""}"><span style="width:${(
        c.degree * 100
      ).toFixed(0)}%"></span></div></td>
<td class="num">${Math.round(c.degree * 100)}%</td>
<td class="num">${c.shared}</td>
<td><span class="tag ${escapeHtml(c.kind)}">${escapeHtml(c.kind)}</span></td></tr>`,
    )
    .join("");

  const exclusionNote =
    git === null
      ? "git 履歴なし（churn / coupling は計算されていません）"
      : `${git.commitCount} commits since ${escapeHtml(git.since)} — 除外: ${
          git.exclusions.merges
        } merge, ${git.exclusions.bots} bot, ${git.exclusions.formatOnly} format-only, ${
          git.exclusions.ignoreRevs
        } ignore-revs${git.shallow ? " ⚠ shallow clone のため精度が低下しています" : ""}`;

  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>dowsing report — ${escapeHtml(report.meta.repoRoot.split("/").pop() ?? "")}</title>
<style>${STYLE}</style></head><body><div class="wrap">
<h1>dowsing report</h1>
<div class="sub"><code>${escapeHtml(report.meta.repoRoot)}</code><br>
generated ${escapeHtml(report.meta.generatedAt)} · complexity proxy: <b>${escapeHtml(
    report.config.complexity,
  )}</b></div>

<div class="cards">
<div class="card"><div class="n">${report.workspace.packages.length}</div><div class="l">packages</div></div>
<div class="card"><div class="n">${report.files.length}</div><div class="l">files</div></div>
<div class="card"><div class="n">${git?.commitCount ?? 0}</div><div class="l">commits</div></div>
<div class="card"><div class="n">${hidden.length}</div><div class="l">hidden coupling</div></div>
<div class="card"><div class="n">${report.packageGraph.edges.length}</div><div class="l">package edges</div></div>
</div>
<div class="note">${exclusionNote}</div>

<h2>📌 Top findings</h2>
${findingsHtml === "" ? '<div class="note">findings なし</div>' : findingsHtml}

<h2>🔥 Hotspots — 頻繁に変更される × 複雑</h2>
<table><thead><tr><th>#</th><th>file</th><th>score</th><th>value</th>
<th>commits</th><th>LoC</th><th>authors</th><th>package</th></tr></thead>
<tbody>${filesHtml}</tbody></table>
<div class="note">score = rank(変更頻度) × rank(複雑度)。両方が高いものだけが上位に来ます。</div>

<h2>📦 Package risk</h2>
<table><thead><tr><th>package</th><th>hotspot Σ</th><th>health</th><th>bus</th>
<th>files</th><th>LoC</th><th>file-commits</th></tr></thead>
<tbody>${packagesHtml}</tbody></table>

${
  busHtml === ""
    ? ""
    : `<h2>🚌 Bus factor — 知識が 1 人に集中しているパッケージ</h2>
<table><thead><tr><th>package</th><th>bus factor</th><th>files</th><th>key developers</th></tr></thead>
<tbody>${busHtml}</tbody></table>
<div class="note">Avelino et al. (ICPC 2016) の DOA + 貪欲法。<b>個人の評価に使わないでください</b> — チームのリスク把握のための指標です。</div>`
}

${
  healthHtml === ""
    ? ""
    : `<h2>🩺 Code Health — 減点の内訳</h2>
<div class="note">health = 10 − Σ(weight × severity)、下限 1.0。<b>式・閾値・重みはすべて公開</b>しており、下の内訳から再現できます。</div>
${healthHtml}`
}

<h2>🔗 Change coupling</h2>
${
  couplingHtml === ""
    ? '<div class="note">該当なし</div>'
    : `<table><thead><tr><th>a</th><th>b</th><th></th><th>degree</th><th>shared</th><th>kind</th></tr></thead>
<tbody>${couplingHtml}</tbody></table>
<div class="note"><b>hidden</b> = 依存グラフに辺がないのに共変更（構造に現れない結合＝見落としリスク）。
<b>type-only</b> = 型でしか繋がっていない。degree = 2·|A∩B| / (|A|+|B|)。</div>`
}

<h2>ℹ️ 計算条件</h2>
<div class="note">
すべての式・閾値は<a href="${METRICS_URL}">公開されています</a>。何を除外しているかは<a href="${DATA_QUALITY_URL}">データ品質</a>を参照。
${
  report.coupling === null
    ? ""
    : `<br>coupling filters: minRevisions=${report.coupling.filters.minRevisions},
minShared=${report.coupling.filters.minShared}, minDegree=${report.coupling.filters.minDegree},
巨大 changeset(&gt;${report.coupling.filters.maxChangesetSize} files) を ${report.coupling.excludedLargeChangesets} 件除外`
}
<br>閾値は仮説です。リポジトリごとに校正してください（<code>dowsing.config.ts</code>）。
<br>このレポートは <a href="${DOCS_URL}">dowsing</a> が生成しました（<code>npx -y dowsing report</code>）。
</div>
</div>
<script type="application/json" id="dowsing-data">${embedJson(report)}</script>
</body></html>`;
}
