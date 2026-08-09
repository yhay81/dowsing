---
description: "从编码代理使用 dowsing"
---

# 编码代理集成

dowsing 的设计把**编码代理当作首要使用者**。面向代理的接口是先做的，面向人的表格与报告在后。

## 为什么代理优先

CodeScene 设计时的前提是「技术负责人看仪表盘」。今天，是 Claude Code 这样的代理在决定改什么，并且动手去做。

代理不需要一条「这个文件很复杂」的告警。它需要的是**可以核实的观测值**：正在编辑的文件在历史上和谁一起改动（附提交作为证据）、一个文件改了会暴露什么、改动频率是真实的还是重命名噪声。dowsing 以结构化数据返回这些，并刻意把判断留给代理——它自己的[验证](/zh/metrics/validation)表明，把数字预先合成一个分数没有任何增益；活下来的是分解后的证据。

## 没有 MCP 服务器

Phase 1 实现过，但在 2026-07-31 删除了。它暴露的每个 tool 都与一个 CLI 子命令一一对应，而代理本来就能执行 shell。为同一件事维护两套接口只会增加成本；另一方面，MCP 的 tool 定义会常驻上下文，而实际调用在一次会话中只有一两次。

留下来的东西更小，覆盖面却更广。

```bash
dowsing --help
```

这份输出就是**唯一权威**：命令与选项列表之后，还有表格无法表达的部分——dowsing 对仓库的前提要求、输出格式、退出码，以及缓存行为。没有单独的 `--agent-help`：代理本来就会敲 `--help`，多一个标志只会让命令列表变成两处维护并逐渐失真。

每个命令都支持 `--json`，所以代理读的是数据，而不是排好版的表格。

## 安装 Agent Skill

CLI 本身就能用。可选的 [Agent Skill](https://github.com/yhay81/dowsing/tree/main/skills/dowsing) 让兼容的代理知道何时该用 dowsing，更重要的是——**怎么读返回的东西**。

```bash
gh skill install yhay81/dowsing dowsing --agent claude-code --scope user
```

把 `claude-code` 换成你的宿主：`codex`、`cursor`、`github-copilot`、`opencode`、`cline`、`kiro-cli` 或 `windsurf`。想让代理自己安装，就让它读 [install-agent.md](https://dowsing.yhay81.com/install-agent.md)。

skill 里刻意不写任何选项——那些活在 `--help` 里，所以 CLI 变更时 skill 不会过时。它承载的是解释：

- **最常改动文件表按单纯的变更频率排序**——末尾的 `score` 是已降级的旧合成分数，绝不能被呈现为「修哪里回报最大」
- **把共变更警告当作问题，不是指令**——打开伙伴文件、自行判断，采纳时引用证据提交
- **说「未找到静态导入方」，绝不说「未使用」**——别名、动态导入和外部使用者对静态解析不可见
- **不要只因复杂就提议一个零提交的文件**——没人碰它，改了也没有回报
- **发现 hidden coupling 一定用 `dowsing why` 求证**——复制粘贴的代码和刻意约定的协议，在数字上完全一样
- **不要按面值接受 churn**——`effectiveRatio` 偏低说明是重命名把它撑起来的
- **health 必须连同扣分明细一起给出**——只说「health 4.9」无法据此行动
- **bus factor 是风险，不是对个人的评价**

## 告诉仓库，而不只是告诉你的宿主

Skill 是按宿主安装的，只能影响安装者自己的代理。写进 `AGENTS.md` 的一行则随仓库传播——在这个仓库里工作的**任何宿主的代理**都会读到，包括从没听说过 dowsing 的那些。

```bash
npx dowsing init            # 向 AGENTS.md 追加 dowsing 小节
npx dowsing init --dry-run  # 先看看会写入什么
```

重复执行不会重复添加，只会更新那一节。

## 动手之前：`dowsing impact`

在代理触碰一个承重文件之前，一条命令就能告诉它这个文件暴露了什么。

```bash
dowsing impact src/core/structure.ts --json
```

对每个 export：有多少文件导入这个名字、其中多少是仅类型导入（编译期暴露、没有运行时波及）、哪些 barrel 把它继续转发出去。转发的文件同时也被计为该名字的导入方——两列相互重叠，代理绝不能把它们相加。`import * as ns` 的导入方被单独统计为可能触达任何 export 的整体引用。

比数字更重要的是两条措辞规则：

- 没有静态引用路径的 export 是**「未找到静态导入方」——不是「未使用」**。tsconfig 路径别名、动态导入、`import x = require()`，以及仓库之外的使用者，静态解析都看不见；未解析导入的数量会被打印出来，让盲区保持可见。
- 结果是「**如果**文件变化」时的暴露面——一个估量改动大小的输入，绝不是这个文件会被改动的预测。

与依赖历史的命令不同，`impact` 每次运行都重新扫描当前源码——没有缓存，也没有 `--refresh`。先运行 `dowsing analyze`，它还会附上来自历史的共变更上下文。

## 宣告改动完成之前：`dowsing diff`

修改是代理的工作；dowsing 指出该看哪里，然后测量发生了什么。

```bash
dowsing diff origin/main --co-change
```

加上 `--co-change`（或配置里的 `diff.coChange` 块）后，它的 `missedCoChanges` 会点名那些历史上与代理编辑过的文件在同一提交中变动的文件——包括没有任何 import 连接的配对，grep 和模块图都展示不了——每条附共享提交数与证据提交哈希：

```
🔗 通常与这些文件一起改动、但本次未被触及：
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    （最近 45 次变更中一起出现 41 次，91%，无依赖边）
    例: 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30
```

这个警告是建议性的，是一个**问题而非指令**：代理应当打开伙伴文件，判断这次改动是否意味着那边也要改，并在采纳时引用证据。每次运行至多三条，没有遗漏时保持沉默，绝不让构建失败；刻意分开演化的配对写进 `diff.ignoreCoChangePairs`，就再也不会出现。事前登记的有用性研究已测得这些警告的信号仅为对照组的约 1.26 倍、未达合格线（[数字在此](/zh/metrics/validation)），因此它们默认关闭；代理不得把一条警告本身当作证明来引用。

同一次运行还会在两个版本上重新测量每个变更文件，报告复杂度实际移动了多少。它不关心是谁改的——人写的提交、代理的重构，或 CI 里的 PR——变差时也和变好时一样如实报告。

## 每次结果都会附带的信息

分析结果里包含**这次分析是在什么条件下跑的**。

```json
{
  "meta": {
    "git": {
      "since": "12 months ago",
      "commitCount": 3920,
      "exclusions": { "merges": 6, "bots": 0, "formatOnly": 1 },
      "shallow": false
    }
  },
  "config": { "complexity": "loc" }
}
```

这样代理报告的就不是「它被改了 255 次」，而是「最近 12 个月 255 次，已排除合并与 bot 提交」。

## 重复调用很便宜

大仓库首次分析也只要几秒。结果缓存在 `.dowsing/cache`，以 HEAD、工作区状态和分析选项为键——所以同一会话里 `hotspots`、`coupling`、`why` 连着敲都是秒回。

命中缓存时会在 stderr 明确说明，而不会伪装成一次新的分析。改动较大之后加上 `--refresh`。例外是 `impact`：它每次运行都重新扫描当前源码，不接受任何缓存标志。
