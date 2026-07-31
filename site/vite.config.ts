import { defineConfig } from "vite-plus";

// VitePress の設定は .vitepress/config.ts にある。ここはタスク定義だけ。
export default defineConfig({
  run: {
    tasks: {
      build: {
        // docs/ が唯一の情報源なので、サイトビルドの前に同期する
        command: "node scripts/sync-docs.mjs && vitepress build",
        // 生成先とキャッシュは入力に含めない（含めると毎回キャッシュミスになる）
        input: [
          { auto: true },
          "!design/**",
          "!.vitepress/cache/**",
          "!.vitepress/dist/**",
          { pattern: "docs/**", base: "workspace" },
        ],
        // 注: キャッシュからの復元は既存ファイルを消さずに上書きする。
        // dist を消さずに復元すると古いハッシュ付きチャンクが残るので、
        // 出力を検証したいときは `vp cache clean` してから回すこと
        output: [".vitepress/dist/**"],
      },
    },
  },
});
