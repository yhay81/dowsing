---
"dowsing": minor
---

New command `dowsing backtest` — measure the co-change warning's precision on **your repository's own history** before opting in. The pre-registered 8-repository study failed at the median (ratio 1.26×), but the per-repository spread was wide (0.68× to 3.45×), so the only ratio that matters for the opt-in decision is yours. The command replays your history through the exact selection logic `diff --co-change` uses, checks each fired warning for a corrective partner edit within the follow-up window, compares against matched cold controls, and gives a heuristic verdict against the study's own per-repository bar (ratio ≥ 2, precision ≥ 0.4, ≥ 20 fire points). Falsification culture as a feature: measure first, then enable.
