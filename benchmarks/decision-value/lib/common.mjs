/**
 * Shared definitions for the decision-value harness.
 *
 * Every constant here is part of the frozen spec in
 * docs/11-validation-methodology.md (Appendix A). Change one and the golden
 * fixture (fixture.mjs) must be updated with re-derived hand computations —
 * that is the point of having it.
 */

/**
 * Spec revision. Bump when any definition below changes meaning.
 * dv2 (2026-08-01): widened bot patterns (bracket-less machine accounts) and
 * the value-only bump-CU exclusion — docs/11 addendum item 9.
 */
export const SPEC = "dv2";

/** Files the harness scores, mirroring benchmarks/defect-prediction/run.mjs. */
export const ANALYSABLE = /\.(ts|tsx|mts|cts)$/;
export const DTS = /\.d\.(ts|mts|cts)$/;

/**
 * Paths never tracked, mirroring EXCLUDED_PATH_PATTERNS in
 * packages/cli/src/core/git/log.ts (generated/vendored/lockfiles). Applied as
 * git pathspec excludes so they never enter the stream.
 */
export const EXCLUDED_PATHSPECS = [
  ":(exclude,glob)**/node_modules/**",
  ":(exclude,glob)**/dist/**",
  ":(exclude,glob)**/build/**",
  ":(exclude,glob)**/out/**",
  ":(exclude,glob)**/coverage/**",
  ":(exclude,glob)**/vendor/**",
  ":(exclude,glob)**/generated/**",
  ":(exclude,glob)**/__generated__/**",
  ":(exclude,glob)**/*.generated.ts",
  ":(exclude,glob)**/*.gen.ts",
  ":(exclude,glob)**/*.min.js",
];

/** Pathspec limiting the stream to analysable sources. */
export const INCLUDE_PATHSPECS = [
  ":(glob)**/*.ts",
  ":(glob)**/*.tsx",
  ":(glob)**/*.mts",
  ":(glob)**/*.cts",
];

/**
 * Bot detection, mirroring isBotAuthor in packages/cli/src/core/git/log.ts.
 * Kept literally identical so exclusions are symmetric with the tool.
 * Beyond `[bot]` brackets: names ending in a standalone bot/robot token and
 * emails whose local part ends in -bot / +…-bot / -robot (observed evaders:
 * storybook-bot, Angular Robot). No substring matching — stevenprobot@gmail.com
 * is a person, universal-robots.com is a domain, "Jan Bot" is a real name.
 */
export const BOT_NAME = /\[bot\]|(^|[-_.])(ro)?bot$/i;
export const BOT_EMAIL =
  /(^|\.)(dependabot|renovate|github-actions|greenkeeper)(\[bot\])?@|\[bot\]@users\.noreply|[-+](ro)?bot@/i;

/** Commit-message labels (subjects only; docs/11 §3.2, §3.4, §9). */
export const FIX_STRICT = /^(fix|hotfix)(\([^)]*\))?!?:/i;
export const FIX_LOOSE = /\bfix(es|ed|ing)?\b|\bbug\b/i;
export const REVERT = /^revert\b/i;
export const REVERT_BODY = /this reverts commit ([0-9a-f]{7,40})/i;
export const REFACTOR = /^refactor(\([^)]*\))?!?:/i;

/** Sweep guard: a CU touching more than this share of tracked files. */
export const SWEEP_SHARE = 0.3;

/**
 * Value-only bump detection (docs/11 §2.2 as amended; addendum item 9).
 * Mirrors the tool's AST `value-only` verdict (docs/04-metrics.md §C-2) in
 * the harness's medium: a diff line pair is a value-only rewrite when the
 * lines are identical after every string literal and standalone number is
 * replaced with a placeholder. A CU whose every hunk pairs its deletions and
 * additions this way is release automation (version bumps, build stamps),
 * not engineering, and is excluded like bots and sweeps.
 *
 * Known approximation: single-line literals only — a value change inside a
 * multi-line template literal stays a real change (conservative direction).
 */
const STRING_LITERAL_RE =
  /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
const NUMBER_LITERAL_RE = /(?<![\w$.])\d[\w.]*/g;
export const normalizeLineValues = (line) =>
  line
    .replace(STRING_LITERAL_RE, '"§"')
    .replace(NUMBER_LITERAL_RE, "0")
    .replace(/\s+/g, " ")
    .trim();
/** Per-hunk cap on collected lines; larger hunks are never value-only. */
export const VALUE_ONLY_MAX_LINES = 400;

/** Rework age buckets in days (cumulative: d30 includes d14). */
export const REWORK_BUCKETS_DAYS = [14, 30, 60];

/** Deaths within this many days of the file's own birth are not rework. */
export const NEWBORN_DAYS = 14;

const DAY = 24 * 3600;
export const days = (n) => n * DAY;

/** Packed line record: seconds*4 + flags. t=0 means "ancient" (pre-window). */
export const FLAG_EX = 1; // born in an excluded CU
export const FLAG_BLANK = 2;
export const packLine = (t, ex, blank) =>
  t * 4 + (ex ? FLAG_EX : 0) + (blank ? FLAG_BLANK : 0);
export const lineTime = (v) => Math.floor(v / 4);
export const lineFlags = (v) => v & 3;

export const isBlankLine = (content) => /^[ \t]*$/.test(content);

export function addMonthsUTC(iso, months) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export const isoToSec = (iso) => Date.parse(`${iso}T00:00:00Z`) / 1000;

/**
 * Rank in 0-1 = (#values strictly below) / (n-1), identical to
 * benchmarks/defect-prediction/run.mjs rankNormalize, so recomputed scores
 * match the shipped formula's semantics.
 */
export function rankNormalize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (v) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    return sorted.length <= 1 ? 1 : lo / (sorted.length - 1);
  };
}

/** Deterministic PRNG (mulberry32) for the null band. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a over a string, for deriving per-cell seeds from the base seed. */
export function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** One-sided sign test: P(X >= wins) for X ~ Binomial(n, 1/2). */
export function signTestP(wins, n) {
  if (n === 0) return null;
  let p = 0;
  for (let k = wins; k <= n; k++) p += binom(n, k);
  return p / 2 ** n;
}

function binom(n, k) {
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

export const median = (xs) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
