---
"dowsing": minor
---

`dowsing diff` now warns when a changed file's historical co-change twin was left untouched — at file granularity, with receipt commits. Each warning is a falsifiable claim ("in 7 of 8 recent meaningful changes to A, B changed in the same commit — here are the hashes"), capped at 3 per run, advisory only (never fails the build), and silent when nothing is missed. Pairs that intentionally diverge can be muted for good via `diff.ignoreCoChangePairs` in `dowsing.config.ts`; thresholds live under `diff.coChange`. Files deleted at head are never suggested. Whether these warnings correlate with real missed edits is unvalidated so far — the pre-registered study design is in docs/12 — which is why they are advisory and carry their own evidence.
