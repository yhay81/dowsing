import { defineConfig } from "vite-plus";
import { packageTasks } from "../../tooling/vite-tasks.js";

export default defineConfig({
  pack: {
    // 実行ファイルと、設定ファイル用の defineConfig だけ
    entry: ["src/bin.ts", "src/index.ts"],
    dts: true,
    format: ["esm"],
  },
  run: { tasks: packageTasks },
});
