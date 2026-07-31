import { createRequire } from "node:module";

/**
 * 自身のバージョン。
 *
 * レポートの `meta.toolVersion` と `dowsing --version` はここから来る。定数を
 * 手で書くとリリースのたびに更新漏れが起き、「どのバージョンが出した数字か」
 * が追えなくなる（`dowsing diff` はバージョン跨ぎで比較しうる）。
 *
 * バンドル後は `dist/bin.mjs`、開発時は `src/version.ts` なので、どちらでも
 * `../package.json` が自身のマニフェストになる。
 */
const require = createRequire(import.meta.url);

export const TOOL_VERSION: string = (
  require("../package.json") as { version: string }
).version;
