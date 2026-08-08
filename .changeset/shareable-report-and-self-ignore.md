---
"dowsing": patch
---

Stop the HTML report from carrying email addresses, and make `.dowsing/` ignore itself.

- **`dowsing report`** embeds the analysis as JSON so the file is self-contained
  and shareable. The tables only ever showed the local part of an address, but
  the embedded payload carried the full address of the main developer of _every_
  file, so opening the report in a text editor produced the contributor list.
  Addresses in the payload are now reduced to the same local part the tables
  show. `findings[].evidence` is matched on shape rather than key name, so a
  finding added later cannot reintroduce the leak. `.dowsing/dowsing.json` is
  unchanged — it stays in the repository being analysed.
- **`.dowsing/` now contains a `.gitignore`** that ignores itself. dowsing writes
  into the repository it analyses, and without this the first run left an
  untracked directory in the user's `git status` — noise at best, and a
  multi-megabyte cache committed by `git add .` at worst. An existing
  `.gitignore` is never overwritten, and a `--out` path outside `.dowsing/`
  is left alone.
- **`dowsing init`** used to print "already up to date" and change nothing when
  the section's closing marker was missing, leaving the file broken while
  reporting success. It now fails with a message naming the file, rather than
  guessing where a damaged block ends.
