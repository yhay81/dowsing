import { defineConfig } from "vitepress";

export default defineConfig({
  title: "dowse",
  description:
    "TypeScript モノレポのための振る舞いベースコード分析 — 限られた時間でどこを直せば一番効くのか",
  lang: "ja",
  // Cloudflare Workers で dowse.yhay81.com のルートに配信する（base は既定の "/"）
  cleanUrls: true,
  lastUpdated: true,

  // 独自ドメインに移したので正規 URL が定まった。sitemap を出す
  sitemap: { hostname: "https://dowse.yhay81.com/" },

  head: [
    ["meta", { name: "theme-color", content: "#3b6ea5" }],
    ["meta", { property: "og:type", content: "website" }],
    [
      "meta",
      {
        property: "og:title",
        content: "dowse — behavioral code analysis for TypeScript monorepos",
      },
    ],
    ["meta", { property: "og:url", content: "https://dowse.yhay81.com/" }],
  ],

  themeConfig: {
    nav: [
      { text: "はじめに", link: "/guide/what-is-dowse" },
      { text: "コマンド", link: "/reference/cli" },
      { text: "メトリクス", link: "/metrics/" },
      { text: "設計", link: "/design/" },
    ],

    sidebar: {
      "/guide/": [
        {
          text: "はじめに",
          items: [
            { text: "dowse とは", link: "/guide/what-is-dowse" },
            { text: "クイックスタート", link: "/guide/quick-start" },
            { text: "結果の読み方", link: "/guide/reading-results" },
          ],
        },
        {
          text: "使いこなす",
          items: [
            { text: "エージェント統合 (MCP)", link: "/guide/agents" },
            { text: "CI 連携", link: "/guide/ci" },
            { text: "閉ループで直す", link: "/guide/closing-the-loop" },
          ],
        },
      ],
      "/reference/": [
        {
          text: "リファレンス",
          items: [
            { text: "CLI コマンド", link: "/reference/cli" },
            { text: "MCP tools", link: "/reference/mcp" },
            { text: "dowse.json スキーマ", link: "/reference/schema" },
          ],
        },
      ],
      "/metrics/": [
        {
          text: "メトリクス",
          items: [
            { text: "式と根拠の一覧", link: "/metrics/" },
            { text: "履歴データの落とし穴", link: "/design/09-pitfalls" },
          ],
        },
      ],
      "/design/": [
        {
          text: "方針",
          items: [
            { text: "索引", link: "/design/" },
            { text: "ビジョンと差別化", link: "/design/00-vision" },
            { text: "ロードマップと実測", link: "/design/10-roadmap" },
          ],
        },
        {
          text: "調査",
          items: [
            {
              text: "CodeScene が何をしているか",
              link: "/design/01-codescene",
            },
            { text: "学術的根拠", link: "/design/02-foundations" },
            { text: "競合と空白地帯", link: "/design/03-landscape" },
          ],
        },
        {
          text: "設計",
          items: [
            { text: "メトリクス定義", link: "/design/04-metrics" },
            { text: "アーキテクチャ", link: "/design/05-architecture" },
            { text: "技術選定", link: "/design/06-stack" },
            { text: "可視化", link: "/design/07-visualization" },
            { text: "CLI 設計", link: "/design/08-cli" },
            { text: "実装上の落とし穴", link: "/design/09-pitfalls" },
          ],
        },
      ],
    },

    socialLinks: [{ icon: "github", link: "https://github.com/yhay81/dowse" }],

    footer: {
      message: "MIT ライセンスで公開されています",
      copyright: "Copyright © 2026 Yusuke Hayashi",
    },

    search: { provider: "local" },

    outline: { level: [2, 3], label: "このページの内容" },
    docFooter: { prev: "前へ", next: "次へ" },
    darkModeSwitchLabel: "テーマ",
    returnToTopLabel: "トップへ",
    sidebarMenuLabel: "メニュー",
    lastUpdatedText: "最終更新",
  },
});
