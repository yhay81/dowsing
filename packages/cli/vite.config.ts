import { defineConfig } from "vite-plus";
import { packageTasks } from "../../tooling/vite-tasks.js";

export default defineConfig({
  pack: {
    // 実行ファイルのみ。ライブラリとしては公開しないので dts は不要
    entry: ["src/bin.ts"],
    dts: false,
    format: ["esm"],
  },
  run: { tasks: packageTasks },
});
