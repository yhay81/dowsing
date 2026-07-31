import { createRequire } from "node:module";

/**
 * Our own version.
 *
 * Both `meta.toolVersion` in a report and `dowsing --version` come from here.
 * Hand-writing the constant means forgetting to bump it at some release, after
 * which you can no longer tell which version produced a given number — and
 * `dowsing diff` may well compare across versions.
 *
 * Bundled it lives at `dist/bin.mjs`, in development at `src/version.ts`, so
 * `../package.json` is our own manifest either way.
 */
const require = createRequire(import.meta.url);

export const TOOL_VERSION: string = (
  require("../package.json") as { version: string }
).version;
