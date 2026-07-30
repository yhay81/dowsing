import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/bin.ts"],
  dts: false,
  format: ["esm"],
});
