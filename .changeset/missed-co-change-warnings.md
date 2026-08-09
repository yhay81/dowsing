---
"dowsing": minor
---

`dowsing diff` can now warn when a changed file's historical co-change twin was left untouched — at file granularity, with receipt commits. Each warning is a falsifiable claim ("in 7 of 8 recent meaningful changes to A, B changed in the same commit — here are the hashes"), capped at 3 per run, advisory only (never fails the build), and silent when nothing is missed. Pairs that intentionally diverge can be muted for good via `diff.ignoreCoChangePairs`; files deleted at head are never suggested.

The feature is **opt-in** (`--co-change` or a `diff.coChange` block in `dowsing.config.ts`), not on by default: the pre-registered usefulness study (docs/12, run on 8 repositories × 2 years of history) found that warned pairs received a corrective partner edit only ~1.26× more often than matched controls — short of the frozen pass bar of 2× and ≥40% — and the originally planned thresholds blew the noise budget, so the defaults were raised to confidence ≥ 0.75 / shared ≥ 8 (the noise-passing values, chosen without looking at precision). The numbers are published either way. What remains true and checkable: each warning is a real historical pattern with its receipts attached.
