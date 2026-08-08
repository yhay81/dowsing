import { defineConfig, type DefaultTheme } from "vitepress";

/**
 * 3 言語（en / ja / zh）でページ構成は同一。ナビとサイドバーを言語ごとに
 * 手で書くと必ずずれるので、ラベルだけ差し替えて生成する。
 */
interface Labels {
  guide: string;
  advanced: string;
  metrics: string;
  reference: string;
  whatIsDowse: string;
  quickStart: string;
  readingResults: string;
  agents: string;
  ci: string;
  closingTheLoop: string;
  formulas: string;
  foundations: string;
  dataQuality: string;
  validation: string;
  cli: string;
  schema: string;
  outline: string;
  prev: string;
  next: string;
  search: string;
  lastUpdated: string;
  darkMode: string;
  returnToTop: string;
  menu: string;
  footer: string;
}

/** 言語ごとの URL 接頭辞（既定言語は空） */
function nav(p: string, l: Labels): DefaultTheme.NavItem[] {
  return [
    { text: l.guide, link: `${p}/guide/what-is-dowsing` },
    { text: l.metrics, link: `${p}/metrics/` },
    { text: l.reference, link: `${p}/reference/cli` },
  ];
}

function sidebar(p: string, l: Labels): DefaultTheme.SidebarItem[] {
  return [
    {
      text: l.guide,
      items: [
        { text: l.whatIsDowse, link: `${p}/guide/what-is-dowsing` },
        { text: l.quickStart, link: `${p}/guide/quick-start` },
        { text: l.readingResults, link: `${p}/guide/reading-results` },
      ],
    },
    {
      text: l.advanced,
      items: [
        { text: l.agents, link: `${p}/guide/agents` },
        { text: l.ci, link: `${p}/guide/ci` },
        { text: l.closingTheLoop, link: `${p}/guide/closing-the-loop` },
      ],
    },
    {
      text: l.metrics,
      items: [
        { text: l.formulas, link: `${p}/metrics/` },
        { text: l.foundations, link: `${p}/metrics/foundations` },
        { text: l.dataQuality, link: `${p}/metrics/data-quality` },
        { text: l.validation, link: `${p}/metrics/validation` },
      ],
    },
    {
      text: l.reference,
      items: [
        { text: l.cli, link: `${p}/reference/cli` },
        { text: l.schema, link: `${p}/reference/schema` },
      ],
    },
  ];
}

function themeConfig(p: string, l: Labels): DefaultTheme.Config {
  return {
    nav: nav(p, l),
    sidebar: sidebar(p, l),
    outline: { level: [2, 3], label: l.outline },
    docFooter: { prev: l.prev, next: l.next },
    // alpha.19 で `lastUpdatedText` が `lastUpdated.text` に移った
    lastUpdated: { text: l.lastUpdated },
    darkModeSwitchLabel: l.darkMode,
    returnToTopLabel: l.returnToTop,
    sidebarMenuLabel: l.menu,
    footer: {
      message: l.footer,
      copyright: "Copyright © 2026 Yusuke Hayashi",
    },
  };
}

const en: Labels = {
  guide: "Guide",
  advanced: "Going further",
  metrics: "Metrics",
  reference: "Reference",
  whatIsDowse: "What is dowsing?",
  quickStart: "Quick start",
  readingResults: "Reading the results",
  agents: "Coding agents",
  ci: "CI integration",
  closingTheLoop: "Measuring the effect",
  formulas: "Every formula",
  foundations: "Why these metrics",
  dataQuality: "Trusting the data",
  validation: "Does it work?",
  cli: "CLI commands",
  schema: "dowsing.json schema",
  outline: "On this page",
  prev: "Previous",
  next: "Next",
  search: "Search",
  lastUpdated: "Last updated",
  darkMode: "Appearance",
  returnToTop: "Return to top",
  menu: "Menu",
  footer: "Released under the MIT License",
};

const ja: Labels = {
  guide: "ガイド",
  advanced: "使いこなす",
  metrics: "メトリクス",
  reference: "リファレンス",
  whatIsDowse: "dowsing とは",
  quickStart: "クイックスタート",
  readingResults: "結果の読み方",
  agents: "エージェント統合",
  ci: "CI 連携",
  closingTheLoop: "効果を実測する",
  formulas: "式の一覧",
  foundations: "なぜこの指標か",
  dataQuality: "数字を信じてよいか",
  validation: "本当に効くのか",
  cli: "CLI コマンド",
  schema: "dowsing.json スキーマ",
  outline: "このページの内容",
  prev: "前へ",
  next: "次へ",
  search: "検索",
  lastUpdated: "最終更新",
  darkMode: "テーマ",
  returnToTop: "トップへ",
  menu: "メニュー",
  footer: "MIT ライセンスで公開されています",
};

const zh: Labels = {
  guide: "指南",
  advanced: "进阶",
  metrics: "指标",
  reference: "参考",
  whatIsDowse: "dowsing 是什么",
  quickStart: "快速开始",
  readingResults: "如何解读结果",
  agents: "编码代理集成",
  ci: "CI 集成",
  closingTheLoop: "实测改善效果",
  formulas: "全部公式",
  foundations: "为什么是这些指标",
  dataQuality: "这些数字可信吗",
  validation: "它真的有用吗",
  cli: "CLI 命令",
  schema: "dowsing.json 结构",
  outline: "本页目录",
  prev: "上一页",
  next: "下一页",
  search: "搜索",
  lastUpdated: "最后更新",
  darkMode: "外观",
  returnToTop: "返回顶部",
  menu: "菜单",
  footer: "基于 MIT 许可发布",
};

export default defineConfig({
  title: "dowsing",
  // Cloudflare Workers で dowsing.yhay81.com のルートに配信する（base は既定の "/"）
  cleanUrls: true,
  // public/ は素材をそのまま配る場所。install-agent.md はエージェントに
  // 「読んで従う」ための手順書なので、HTML に変換せず .md のまま配信する
  srcExclude: ["public/**"],
  lastUpdated: true,

  sitemap: { hostname: "https://dowsing.yhay81.com/" },

  head: [
    ["meta", { name: "theme-color", content: "#3b6ea5" }],
    ["meta", { property: "og:type", content: "website" }],
    [
      "meta",
      {
        property: "og:title",
        content: "dowsing — behavioral code analysis for TypeScript monorepos",
      },
    ],
    ["meta", { property: "og:url", content: "https://dowsing.yhay81.com/" }],
  ],

  locales: {
    root: {
      label: "English",
      lang: "en",
      description:
        "Behavioral code analysis for TypeScript monorepos — find where fixing pays off most.",
      themeConfig: themeConfig("", en),
    },
    ja: {
      label: "日本語",
      lang: "ja",
      description:
        "TypeScript モノレポのための振る舞いベースコード分析 — 限られた時間でどこを直せば一番効くのか",
      themeConfig: themeConfig("/ja", ja),
    },
    zh: {
      label: "简体中文",
      lang: "zh-Hans",
      description:
        "面向 TypeScript monorepo 的行为式代码分析 —— 找出修哪里最划算。",
      themeConfig: themeConfig("/zh", zh),
    },
  },

  themeConfig: {
    socialLinks: [
      { icon: "github", link: "https://github.com/yhay81/dowsing" },
    ],
    search: {
      provider: "local",
      options: {
        locales: {
          ja: {
            translations: {
              button: { buttonText: "検索", buttonAriaLabel: "検索" },
              modal: {
                displayDetails: "詳細を表示",
                resetButtonTitle: "検索をリセット",
                noResultsText: "見つかりませんでした",
                footer: {
                  selectText: "選択",
                  navigateText: "移動",
                  closeText: "閉じる",
                },
              },
            },
          },
          zh: {
            translations: {
              button: { buttonText: "搜索", buttonAriaLabel: "搜索" },
              modal: {
                displayDetails: "显示详情",
                resetButtonTitle: "重置搜索",
                noResultsText: "没有找到结果",
                footer: {
                  selectText: "选择",
                  navigateText: "切换",
                  closeText: "关闭",
                },
              },
            },
          },
        },
      },
    },
  },
});
