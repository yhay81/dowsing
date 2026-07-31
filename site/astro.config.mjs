// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";

export default defineConfig({
  site: "https://yhay81.github.io",
  base: "/dowse",
  trailingSlash: "always",

  integrations: [
    starlight({
      title: "dowse",
      description:
        "TypeScript モノレポのための振る舞いベースコード分析 — 限られた時間でどこを直せば一番効くのか",
      defaultLocale: "root",
      locales: {
        root: { label: "日本語", lang: "ja" },
      },

      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/yhay81/dowse",
        },
      ],

      editLink: {
        baseUrl: "https://github.com/yhay81/dowse/edit/main/site/",
      },

      lastUpdated: true,

      sidebar: [
        {
          label: "はじめに",
          items: [
            { label: "dowse とは", slug: "guide/what-is-dowse" },
            { label: "クイックスタート", slug: "guide/quick-start" },
            { label: "結果の読み方", slug: "guide/reading-results" },
          ],
        },
        {
          label: "使いこなす",
          items: [
            { label: "エージェント統合 (MCP)", slug: "guide/agents" },
            { label: "CI 連携", slug: "guide/ci" },
            { label: "閉ループで直す", slug: "guide/closing-the-loop" },
          ],
        },
        {
          label: "リファレンス",
          items: [
            { label: "CLI コマンド", slug: "reference/cli" },
            { label: "MCP tools", slug: "reference/mcp" },
            { label: "dowse.json スキーマ", slug: "reference/schema" },
          ],
        },
        {
          label: "メトリクス",
          items: [{ label: "式と根拠の一覧", slug: "metrics" }],
        },
        {
          // docs/ から取り込まれる設計ドキュメント（唯一の情報源は repo の docs/）
          label: "設計と調査",
          collapsed: true,
          items: [{ autogenerate: { directory: "design" } }],
        },
      ],

      customCss: ["./src/styles/custom.css"],
    }),
  ],
});
