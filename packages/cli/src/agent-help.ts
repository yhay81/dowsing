/**
 * The extra notes appended to `--help`, aimed at coding agents.
 *
 * The command and option lists are printed by commander, so **they are not
 * repeated here** (copying them guarantees drift — the same reason the Skill
 * carries no flags). What belongs here is what a command table structurally
 * cannot express: requirements, output shapes, exit codes, caching, and how to
 * read the numbers.
 *
 * An agent reaches for `--help`; a dedicated flag like `--agent-help` is not a
 * convention. It would go unnoticed unless the Skill mentioned it, and even then
 * would only add a round-trip, so everything is consolidated into `--help`.
 */
export const AGENT_NOTES = `
Requirements:
  A git repository with real history. With a shallow clone, churn, hotspots, and
  coupling all break (detectable via meta.git.shallow in the output, and warned
  about). It reads only git history and TS/TSX sources — no node_modules, no
  network, no model calls. Analysis never writes to your source tree.

Output:
  Every command except report supports --json. The dowsing.json schema is at
  https://dowsing.yhay81.com/reference/schema and every formula and threshold at
  https://dowsing.yhay81.com/metrics/. Output always carries the conditions the
  analysis ran under (time window, number of excluded commits).

Caching:
  Results are cached under .dowsing/cache, keyed by HEAD, working-tree state, and
  options. A matching key is not re-analysed, so calling several commands in a row
  is cheap. Cache hits are announced on stderr. Use --refresh to re-measure, or
  --no-cache to disable it.

Exit codes:
  0 = success. 1 = a check threshold was violated, or an error.

Reading the numbers:
  hotspot score = rank(change frequency) x rank(complexity), 0-1.
  A complex file scoring 0 is one nobody touches, which makes it a poor
  refactoring target. dowsing does not edit code; after you change something,
  \`dowsing diff <base>\` re-measures both revisions and reports how complexity
  actually moved.
`;
