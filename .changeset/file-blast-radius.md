---
"dowsing": minor
---

Add the file-level blast radius: `files[].graph` reports `dependents` (files importing this one), `typeOnlyDependents` (compile-time-only exposure), `transitiveDependents` (the ripple upper bound through imports) and `dependencies`, computed by static import resolution over the existing oxc scan — no type checker required. Resolution misses (tsconfig aliases, dynamic imports) are counted in the report-level `fileGraph.unresolvedImports` rather than guessed at.
