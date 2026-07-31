import { defineConfig } from "vite-plus";
import { packageTasks } from "../../tooling/vite-tasks.js";

export default defineConfig({
  pack: {
    entry: ["src/index.ts"],
    dts: true,
    format: ["esm"],
  },
  run: { tasks: packageTasks },
});
