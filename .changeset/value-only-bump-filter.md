---
"dowsing": minor
---

Detect release-automation churn. `--verify-churn` gains a `value-only` verdict: a revision whose structure and identifier names are unchanged and only literal values differ (version strings, build stamps) no longer counts toward `effectiveCommits`, and appears as `"value-only"` in `churnVerification.breakdown`. A perpetually re-bumped generated-value file — storybook's `versions.ts` topped every churn ranking this way — now collapses to a tiny `effectiveRatio` with the reason visible. Template-literal text is now part of the AST fingerprint too (previously a template-only edit was misclassified as `format-only`). Bot exclusion additionally catches bracket-less machine accounts: names ending in a standalone `-bot`/`_bot`/`.bot` token and emails whose local part ends in `-bot`/`-robot` (observed: storybook-bot, Angular Robot), while substring matches stay excluded on purpose (`stevenprobot@gmail.com` is a person).
