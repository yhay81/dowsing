---
"dowsing": minor
---

Add decomposed change-pattern metrics: `files[].changePattern` (activeDeciles, coChangedFilesMedian, partnerPackages, crossPackageShare, largeCommitShare) and repo-level `changeContext` in the report JSON. Each is a plain count, share, or median judged independently against the repo context — deliberately no composite score, and no calendar units: chronicity is measured in repository-intrinsic time (occupancy of equal-count slices of the window's commit sequence), so repositories of different speeds compare. `--help` documents how agents should read each axis. Exclusions mirror churn; co-change medians skip large changesets like coupling does.
