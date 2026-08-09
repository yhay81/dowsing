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

Window — two first-class modes; pick per use case:
  Intrinsic (default): the last 1000 qualifying change units, measured in the
  repository's own clock. Resize with --window <n>. Choose this for "where is
  this codebase hurting", cross-repository comparison, and slow repositories
  where a calendar window would contain too few commits to say anything.
  Calendar (--since / --until): choose this when the QUESTION is anchored to
  dates — "what changed since the last release / this quarter", team-memory
  horizons, or point-in-time evaluation (score as of a past date with
  --until). Every metric works identically in both modes; meta.git tells you
  which mode produced the numbers (since vs windowCommits). Only the window
  boundary is ever calendar-based — metric definitions themselves never use
  calendar units.

Output:
  Every command except report supports --json. The dowsing.json schema is at
  https://dowsing.yhay81.com/reference/schema and every formula and threshold at
  https://dowsing.yhay81.com/metrics/. Output always carries the conditions the
  analysis ran under (time window, number of excluded commits).

Caching:
  Results are cached under .dowsing/cache, keyed by HEAD, working-tree state, and
  options. A matching key is not re-analysed, so calling several commands in a row
  is cheap. Cache hits are announced on stderr. Use --refresh to re-measure, or
  --no-cache to disable it. .dowsing/ ignores itself, so it stays out of git status.

Exit codes:
  0 = success. 1 = a check threshold was violated, or an error.

Reading the numbers:
  The hotspots table is ordered by change frequency, and size (loc) is shown
  as a cost column, not multiplied into a rank — the composite
  rank(freq) x rank(size) score failed its own falsification harness
  (dowsing.yhay81.com/metrics/validation) and survives only as the trailing
  \`score\` column and JSON field for continuity. A file with commits 0 is one
  nobody touches — a poor refactoring target however complex. dowsing does
  not edit code; after you change something, \`dowsing diff <base>\`
  re-measures both revisions and reports how complexity actually moved.

  files[].changePattern decomposes HOW a file changes into independent plain
  numbers. There is deliberately no combined score — judge each axis on its
  own, against the repo context in changeContext at the report root. Time is
  measured in the repository's own clock (position in the commit sequence),
  never in calendar units — absolute intervals are not comparable between a
  repo shipping 50 commits a day and one shipping 5 a month:
    activeDeciles         the window's commits are split into
                          changeContext.decileCount equal slices (10 when
                          there are >=10 commits); this counts slices with a
                          commit to the file. 10/10 = it never settles;
                          1-2/10 with many commits = one burst.
    recencyIndex          change units since the file's last change (0 = in
                          the newest commit). The intrinsic replacement for
                          "recently touched": it grows as the repository
                          moves on, not as the calendar does.
    coChangedFilesMedian  median OTHER files changed by the same commit, vs
                          changeContext.repoCoChangedFilesMedian (typically 1).
                          High = editing it forces shotgun edits elsewhere.
    partnerPackages       distinct other packages it gets edited with.
                          Many = the file sits across concerns.
    crossPackageShare     share of its commits that also touch another
                          package. High = its package boundary does not
                          contain the change.
    largeCommitShare      share of its commits that were large changesets
                          (excluded from the medians above). High = the other
                          numbers rest on little evidence; read with care.
  Typical readings: chronic AND amplified AND scattered = a separation-of-
  concerns problem worth naming; chronic but solo (median 0-1, no partners) =
  accretion (config tables, version files), usually benign; amplified but not
  chronic = one-off migration noise, check largeCommitShare first.

  files[].graph is the structural axis (computed from imports; no git needed):
    dependents            files importing this one — the immediate blast
                          radius: a contract change here lands on this many
                          files. typeOnlyDependents of them import types only,
                          so their exposure is compile-time, not runtime.
    transitiveDependents  everything that can reach it through imports — the
                          upper bound of a ripple.
    dependencies          resolved imports going out of this file.
  Cross the axes: high dependents AND chronic AND amplified = a load-bearing
  file in flux — the strongest separation-of-concerns signal dowsing emits.
  Resolution is static: tsconfig path aliases and dynamic imports are not
  followed; fileGraph.unresolvedImports at the report root counts what was
  skipped, so you can see how much the graph missed.

  With --verify-churn, files[].churnVerification re-counts a hotspot's commits
  by AST comparison: effectiveCommits counts only structural changes, and
  breakdown says what the rest were (rename-only / format-only / value-only /
  identical). A file whose breakdown is dominated by value-only is a
  perpetually re-generated value file (version bumps, build stamps) — its raw
  churn is release automation, not engineering, so discount it as a
  refactoring target however high it ranks.

Before editing a load-bearing file:
  \`dowsing impact <file> --json\` decomposes the file's blast radius by export
  symbol: which name is imported by how many files, how many of those are
  type-only (compile-time exposure, no runtime blast), which barrels re-export
  it onward, and whether namespace imports may reach any export. Use it to
  size a contract change BEFORE making it — "renaming parseConfig lands on 2
  files; widening the Config type lands on 14, all type-only" — and to spot
  exports with no static importer (verify before deleting: aliases, dynamic
  imports, and external consumers are invisible to it). This is exposure IF
  you change the file — never cite it as a prediction that the file will
  need changing.

Before declaring a change complete:
  Run \`dowsing diff <base>\` on your branch for the measured complexity delta.
  With --co-change (or a diff.coChange block in dowsing.config.ts) it also
  lists missedCoChanges: files that historically changed in the same commit as
  a file you edited — including pairs no import connects, which grep and the
  module graph cannot show you — each with the shared-commit count and receipt
  commit hashes you can verify. These warnings are OFF by default: the
  pre-registered usefulness study found warned pairs get a corrective partner
  edit only ~1.26x more often than matched controls (docs/12 has the numbers),
  so treat a warning strictly as a question backed by history, never as proof
  of a missed edit. Capped at 3, never fails the build; intentionally
  diverging pairs go in diff.ignoreCoChangePairs.
`;
