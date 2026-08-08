---
"dowsing": patch
---

Attach a provenance attestation when publishing.

0.3.0 was the first release actually published by CI, and it confirmed that the
OIDC path works — the registry records it as published by a trusted publisher.
It also showed that provenance is **not** attached on its own: `npm publish`
only generates an attestation when it is asked to, and changesets does not pass
`--provenance`. `publishConfig.provenance` asks for it from the manifest, so it
applies however publish is invoked.

`release.yml` has claimed provenance since it was written; this makes the claim
true from the next release onwards. 0.2.0 (published by hand to bootstrap the
trusted publisher) and 0.3.0 have no attestation and cannot gain one
retroactively.
