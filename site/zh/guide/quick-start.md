---
description: "从 npx dowsing analyze 到深入排查"
---

# 快速开始

## 你需要什么

- **Node.js 22 或更高版本**
- **一个有 git 历史的仓库** —— 改动频率就来自这里
- 一个 TypeScript 代码库（monorepo 或单包都可以）

::: warning 浅克隆下无法工作
用 `git clone --depth 1`，或大多数 CI 的默认设置，历史会被截断，改动频率、hotspot 和耦合就全都是错的。dowsing 会检测并警告，但它打印的数字不可信。在 CI 中请设置 `fetch-depth: 0`。
:::

## 跑起来

无需安装。

```bash
npx dowsing analyze
```

几秒之内你会得到这样的输出——2,238 个文件、3,920 个提交的 monorepo 约需 7 秒。

```
  Discovering workspace... 40 packages (pnpm)
  Reading git history (last 1000 change units)... 3920 commits
    excluded: 6 merge, 0 bot, 1 format-only, 0 ignore-revs
  Parsing AST (oxc)... 2238 files
  Building package graph... 40 packages, 168 edges
  Computing change coupling... 500 file pairs, 25 package pairs (1 hidden)

⚠ Most-changed files (complexity=loc):
┌───┬─────────────────────────────┬─────────┬────────┬─────┬────────┬──────┬─────┬───────┬───────────┐
│ # │ file                        │ commits │ slices │ rec │ co-med │ deps │ loc │ score │ package   │
├───┼─────────────────────────────┼─────────┼────────┼─────┼────────┼──────┼─────┼───────┼───────────┤
│ 1 │ services/api/src/runtime.ts │     255 │  10/10 │   0 │      3 │   12 │ 857 │ 0.999 │ @acme/api │
└───┴─────────────────────────────┴─────────┴────────┴─────┴────────┴──────┴─────┴───────┴───────────┘
  ordered by change frequency; loc is a cost, not a multiplier — dowsing.yhay81.com/metrics/validation

📌 Top findings (where to look first):
  🔥 services/api/src/runtime.ts — 改动频繁且复杂（255 commits, 857 LoC）
  🔗 @acme/admin-web ↔ @acme/customer-web — 无依赖却一起改动了 91 次（耦合度 33%）
```

表格**按单纯的变更频率排序**——后面的列（`slices` = 持续性、`rec` = 以变更单位计的新近度、`co-med` = 同一提交中被拖动的其他文件数的中位数、`deps` = 导入方、`loc` = 作为成本的体积）是留给你判断的彼此独立的观测值。末尾的 `score` 是旧的合成分数，仅为延续性保留：它[在自家的证伪评测中败北](../metrics/validation)，不是排序依据。

完整结果同时写入 `.dowsing/dowsing.json`。

::: tip 为什么要打印排除了什么
每次运行都会声明剔除了合并提交、bot 提交和纯格式化提交。悄悄排除会让你把输出读成「全部分析过了」——而一个你看不出范围的数字，是无法据以行动的。
:::

## 深入排查

### 它们为什么会一起改动？

出现隐藏耦合时，去看背后到底是什么。

```bash
npx dowsing why @acme/admin-web @acme/customer-web
```

```
■ 最常一起改动的文件对
  src/lib/server-api.ts        ↔  src/lib/server-api.ts          13
  src/app/(authed)/page.tsx    ↔  src/app/(authed)/page.tsx      15

■ 代表性提交（从新到旧）
  c23db79c 2026-07-09 给两个 Web 应用都加上会话过期后的重新登录引导 [A:3 B:6 files]
```

两边有同名文件，同样的修改被手工复制。这是抽取到共享包的候选。

### 那个改动频率是真的吗？

```bash
npx dowsing analyze --verify-churn
```

它比对 AST，把真实修改与重命名、格式化区分开。

```
🔍 Churn 验证（AST 比对，前 20 个文件）:
  568 个版本中有 513 个是结构性修改（55 个虚增：仅重命名 12 / 仅格式化 35 / 结构相同（移动等）8）
  ⚠ customer-detail-panel.tsx: 42% 的 churn 未改变任何代码结构
```

它需要对每个版本执行 `git show`，因此是可选项，且只针对前 N 个文件。

### 这个文件如果改了，会暴露什么？

在编辑一个承重文件之前，先问问它的哪些 export 真正承载着影响面。

```bash
npx dowsing impact src/core/config.ts
```

```
src/core/config.ts (@acme/core)
  file blast radius: 12 direct dependents (9 type-only), 38 transitive
┌───────────────┬───────┬───────────┬───────────┬────────────────┐
│ export        │ kind  │ importers │ type-only │ re-exported by │
├───────────────┼───────┼───────────┼───────────┼────────────────┤
│ defineConfig  │ value │         9 │         6 │              1 │
│ DowsingConfig │ type  │         7 │         7 │              1 │
└───────────────┴───────┴───────────┴───────────┴────────────────┘
  no static importer found for: loadLegacyConfig (aliases, dynamic imports, `import x = require()`, and external consumers are invisible here)
```

仅类型导入方只有编译期暴露、没有运行时波及。「未找到静态导入方」刻意不写成「未使用」——静态解析看不见所有东西，这次运行会把自己的盲区打印出来。这是「**如果**你改动这个文件」的暴露面，不是「你会去改它」的预测。各列怎么读，见[如何解读结果](./reading-results)。

### 这个文件为什么复杂？

```bash
npx dowsing health --file src/foo.ts
```

```
  health: 4.9 / 10  (仅按代码行数的基线: 10.0)
  从 10.0 起的扣分:
    -3.00 认知复杂度过高 (50 > 阈值 15, severity 1.00)
         → validateConfig (cognitive=50, L3)
    -2.13 复杂函数 (27 > 阈值 10, severity 0.85)
         → validateConfig (cyclomatic=27, L3)
```

LoC 基线是 10.0，health 却是 4.9——一个短小但密集的文件。只数行数的指标会完全错过它。

### 知识集中在哪里？

```bash
npx dowsing knowledge
```

按包给出 bus factor，以及主要开发者离开后会有多少文件无人负责。

## 从代理中使用

没有需要注册的东西。代理本来就能执行 CLI，而一条命令就能让它了解整个接口。

```bash
npx dowsing --help
```

再装上可选的 Agent Skill，代理就知道什么时候该用它，以及怎么读这些数字：

```bash
gh skill install yhay81/dowsing dowsing --agent claude-code --scope user
```

从此代理就能检查自己的工作——编辑承重文件之前用 `dowsing impact`，宣告改动完成之前用 `dowsing diff`——并用提交作为证据回答「这个文件通常和谁一起改动？」。参见[编码代理集成](./agents)。

## 宣告完成之前，先检查这次改动

```bash
npx dowsing diff origin/main --co-change
```

它会返回两件事。第一，加上 `--co-change`（可选启用）后，如果你改过的某个文件有一个历史上的共变更伙伴这次没被触及，dowsing 会说出来——并附上证据提交：

```
🔗 通常与这些文件一起改动、但本次未被触及：
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    （最近 45 次变更中一起出现 41 次，91%，无依赖边）
    例: 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30
```

它未必需要修改——这条警告是一个有历史背书的问题，不是指令。每次运行至多三条，没有遗漏时保持沉默，绝不让构建失败。这些警告默认关闭：[事前登记的有用性研究](/zh/metrics/validation)测得其信号仅为对照组的约 1.26 倍、未达合格线，因此需要选择启用。第二，每个变更文件都会在两个版本上被重新测量：

```
📉 复杂度实测（base → head）:
  cognitive -41 / cyclomatic -22 / LoC -111
```

谁改的都无所谓——你自己、代理，或者 CI 里的 PR。参见[实测改善效果](./closing-the-loop)。

## 接下来

- [如何解读结果](./reading-results) —— 怎么读这些数字，以及该忽略什么
- [CLI 参考](../reference/cli) —— 全部命令与选项
- [CI 集成](./ci) —— 质量门禁与 PR 评论
