# @dowse/core

The analysis engine behind [**dowse**](https://www.npmjs.com/package/dowse) — workspace
discovery, the git and AST collectors, and every metric (hotspots, change coupling, Code
Health, ownership and bus factor).

**Most people want the CLI, not this package:**

```bash
npx dowse analyze
```

Install this one only if you are building on top of the analysis rather than running it.

```bash
npm install @dowse/core
```

```ts
import { buildReport } from "@dowse/core";

const report = await buildReport(process.cwd(), { since: "12 months ago" });

// files is sorted by hotspot score, findings by severity
console.log(report.files.slice(0, 10));
console.log(report.findings);
```

The shape of the report — and the `schemaVersion` that governs it — is documented in the
[schema reference](https://dowse.yhay81.com/reference/schema). It is `0` today: the layout may
still change between minor versions.

Every formula, threshold, and weight is published at
<https://dowse.yhay81.com/metrics/foundations>, along with where each one stops being
trustworthy.

ESM only. Node.js `^22.18.0 || >=24.11.0`.

## License

MIT
