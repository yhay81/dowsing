---
"dowsing": minor
---

The AST structure-fingerprint engine is now part of the public library API: `fingerprintSource` and `compareStructure` (with `StructureFingerprint` / `StructuralVerdict`) classify a two-revision change as identical / format-only / rename-only / value-only / changed / unknown. This is the project's best-validated asset (manually audited against real diffs; it caught release-bot version bumps by content alone), and the classification is useful outside this CLI — the first external consumer is noopcheck, a separate tool that verifies "this is just a refactor" claims.
