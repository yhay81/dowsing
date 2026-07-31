import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.ts"],
    dts: true,
    format: ["esm"],
  },
  // テストを持たないので build だけ
  run: { tasks: { build: { command: "vp pack" } } },
});
