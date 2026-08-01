---
"dowsing": minor
---

The default analysis window is now the last 1000 qualifying change units instead of "12 months ago" — measured in the repository's own clock, so fast and slow repositories compare. Resize with `--window <n>` (or `window` in the config file). Calendar windowing stays as a first-class second mode: use `--since`/`--until` when the question is date-anchored ("since the release", point-in-time evaluation). `meta.git` now carries `since: string | null` plus `windowCommits: number | null` so the mode is visible in the output. `changePattern` also gains `recencyIndex`: qualifying change units since the file's last change (0 = the newest commit) — the intrinsic replacement for "recently touched".
