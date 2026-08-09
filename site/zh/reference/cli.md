---
description: "全部命令与选项"
---

# CLI 命令

```bash
npx dowsing <command> [options]
```

## 通用选项

大多数命令都可用。

| 选项                  | 默认值   | 说明                                                      |
| --------------------- | -------- | --------------------------------------------------------- |
| `--window <n>`        | `1000`   | 分析窗口（变更单位数）——仓库固有的时钟                    |
| `--since <date>`      | —        | 日历窗口起点——用于以日期为主语的问题（如"发布以来"）      |
| `--until <date>`      | —        | git 时间窗口的终点                                        |
| `--complexity <type>` | `loc`    | 复杂度代理：`loc` \| `cyclomatic` \| `cognitive`          |
| `--json`              | false    | 将 JSON 写到标准输出                                      |
| `--config <path>`     | 自动探测 | 配置文件（`dowsing.config.ts` / `.mts` / `.mjs` / `.js`） |
| `--refresh`           | false    | 忽略缓存，重新分析                                        |
| `--no-cache`          | —        | 既不读也不写缓存                                          |

分析结果缓存在 `.dowsing/cache`，以 HEAD、工作区状态和以上选项为键。命中缓存时会在 stderr 说明。 `.dowsing/` 会自我 ignore，因此不会出现在你的 `git status` 里。

这一页的摘要可以用 `dowsing --help` 得到（也包含前提、输出格式、退出码与缓存）。

---

## analyze

分析 workspace，写出 `.dowsing/dowsing.json`，并打印摘要。

```bash
dowsing analyze [dir]
```

| 选项                 | 默认值                  | 说明                                        |
| -------------------- | ----------------------- | ------------------------------------------- |
| `--top <n>`          | 10                      | 显示的 hotspot 数量                         |
| `--out <path>`       | `.dowsing/dowsing.json` | 输出路径                                    |
| `--verify-churn [n]` | 关闭                    | 用 AST 验证前 N 个文件（默认 20）的改动频率 |
| `--min-degree <n>`   | 0.3                     | 最小耦合度（也接受 `30` 这样的百分比写法）  |
| `--min-shared <n>`   | 5                       | 耦合的最小共享提交数                        |

加上 `--json` 时报告输出到标准输出，不写文件。

---

## hotspots

打印改动最频繁的文件，按变更频率排序，体积作为成本列显示。旧的合成 `score` 只作为末尾的延续性列保留——rank(freq)×rank(size) 这个公式[在自家的证伪评测中败北](/zh/metrics/validation)，它不是排序依据。

```bash
dowsing hotspots [dir] --top 15
```

---

## coupling

显示变更耦合。

```bash
dowsing coupling [dir] --hidden
```

| 选项               | 默认值 | 说明                             |
| ------------------ | ------ | -------------------------------- |
| `--hidden`         | false  | 只显示隐藏耦合（无依赖的共变更） |
| `--files`          | false  | 同时显示文件粒度的耦合           |
| `--top <n>`        | 20     | 行数                             |
| `--min-degree <n>` | 0.3    | 最小耦合度                       |
| `--min-shared <n>` | 5      | 最小共享提交数                   |

::: tip 调低阈值以捞回遗漏
两个非常活跃的包分母很大，会把耦合度压下去。`--min-degree 15` 常常能捞出真实的配对。
:::

---

## why

解释两个对象**为什么**一起改动。

```bash
dowsing why <a> <b>
```

每个对象可以是包名、文件路径或目录——按这个顺序解析（包名 → 精确路径 → 前缀匹配）。

| 选项            | 默认值 | 说明             |
| --------------- | ------ | ---------------- |
| `--cwd <path>`  | `.`    | 要分析的目录     |
| `--top <n>`     | 10     | 显示的文件对数量 |
| `--commits <n>` | 10     | 代表性提交数量   |

```bash
dowsing why @acme/admin-web @acme/customer-web
dowsing why packages/ui src/api --since "6 months ago"
```

---

## impact

一个文件的符号级爆炸半径——在动手编辑**之前**读。

```bash
dowsing impact <paths...>
dowsing impact src/core/config.ts --json
```

| 选项           | 默认值 | 说明                                |
| -------------- | ------ | ----------------------------------- |
| `--cwd <path>` | `.`    | 要分析的目录                        |
| `--top <n>`    | 20     | 显示的 export 行数（JSON 始终完整） |
| `--json`       | false  | 将 JSON 写到标准输出                |

对文件的每个 export：有多少文件导入这个名字、其中多少是仅类型导入（只有编译期暴露、没有运行时波及）、哪些 barrel 把它继续转发出去。通过 `export {x} from` 转发某个名字的文件，同时也被计为该名字的导入方——两列相互重叠，因此绝不要把它们相加。命名空间导入方（`import * as ns`，包括 `export * as ns from`）被单独统计为整体引用，可能触达任何一个 export。

没有静态引用路径的 export 会被列为「未找到静态导入方」——刻意不写「未使用」：tsconfig 路径别名、动态导入、`import x = require()`，以及仓库之外的使用者，静态解析都看不见；未能解析的导入数量会被打印出来，让这个盲区保持可见。

这是「**如果**你改动这个文件」会有的暴露面——一个帮你决定怎么改的观测值，绝不是这个文件会不会被改的预测。它每次运行都重新扫描当前源码（不经过缓存）；先运行 `dowsing analyze`，可以补上来自 git 历史的共变更上下文。

---

## health

显示 Code Health 与坏味道明细。

```bash
dowsing health [dir]
dowsing health --file src/foo.ts    # 单个文件的扣分明细
```

| 选项            | 默认值 | 说明                 |
| --------------- | ------ | -------------------- |
| `--file <path>` | —      | 只显示单个文件的明细 |
| `--top <n>`     | 10     | 行数                 |

---

## knowledge

显示 ownership 与 bus factor。

```bash
dowsing knowledge [dir] --top 15
```

按包给出 bus factor、贡献者列表，以及主要开发者离开后哪些文件会无人负责的模拟。

---

## report

生成自包含的单文件 HTML 报告。它不发起任何外部请求，数据已内嵌，可以直接分享。

```bash
dowsing report [dir] --out report.html
```

因为它就是用来交给别人的，报告中的邮箱地址（包括内嵌的 JSON）都会被缩减为本地部分。
完整的分析结果保留在 `.dowsing/dowsing.json` 中。

---

## init

向 `AGENTS.md` 追加一节 dowsing 说明，让在这个仓库里工作的代理——无论运行在哪个宿主上——都知道这个工具的存在。

```bash
dowsing init
dowsing init --dry-run
```

| 选项            | 默认值      | 说明                   |
| --------------- | ----------- | ---------------------- |
| `--cwd <path>`  | `.`         | 目标目录               |
| `--file <path>` | `AGENTS.md` | 追加到哪个文件         |
| `--dry-run`     | false       | 只打印内容，不写入文件 |

重复执行只会更新那一节，不会重复添加。

---

## check

质量门禁。有违规时退出码为 1。

```bash
dowsing check [dir] --min-file-health 3
```

| 选项                        | 说明                               |
| --------------------------- | ---------------------------------- |
| `--min-file-health <n>`     | 文件 health 下限                   |
| `--min-package-health <n>`  | 包 health 下限                     |
| `--max-hotspot <n>`         | hotspot 分数上限（0–1）            |
| `--min-bus-factor <n>`      | 包 bus factor 下限                 |
| `--max-hidden-coupling <n>` | 隐藏耦合数量上限                   |
| `--sarif <path>`            | 输出 SARIF 供 GitHub Code Scanning |

::: tip 默认什么都不检查
只有你显式指定的阈值才会被执行。请先测量现状，从今天能通过的水平起步。
:::

---

## diff

评估自某个基线以来的改动：遗漏的共变更双子、被触及位置的风险，以及两个版本之间复杂度实际的变化。

```bash
dowsing diff <base>
dowsing diff origin/main --markdown
```

| 选项           | 默认值 | 说明                                   |
| -------------- | ------ | -------------------------------------- |
| `--head <ref>` | `HEAD` | 比较目标                               |
| `--cwd <path>` | `.`    | 要分析的目录                           |
| `--co-change`  | 关闭   | 选择启用「遗漏的共变更双子」警告       |
| `--markdown`   | false  | 把 PR 评论用的 Markdown 输出到标准输出 |
| `--out <path>` | —      | 把 Markdown 写入文件                   |

**遗漏的共变更双子（可选启用）。** 加上 `--co-change`（或在配置里写一个 `diff.coChange` 块）后，当 diff 修改了某个文件，而它在历史上的共变更伙伴（默认 confidence ≥ 0.75、共享提交 ≥ 8）没有被触及时，dowsing 会打印至多三条警告——每条都附上共享提交数与证据提交哈希，让这个主张能在三十秒内被核实；当包级耦合是隐藏耦合时，还会带上「无依赖边」标签。只是建议性的：没有遗漏时保持沉默、从不影响退出码；在 head 已被删除的文件绝不会被提示；刻意分开演化的配对写进 `diff.ignoreCoChangePairs` 后就再也不会被标记。

它们默认关闭，因为[事前登记的有用性研究不合格](/zh/metrics/validation)：被警告的配对随后收到伙伴侧修正编辑的频率，只有匹配对照组的约 1.26 倍，达不到冻结的 2 倍合格线；而且原有阈值超出了噪声预算（这也是默认值如今是 0.75 / 8——通过噪声预算的那组值——的原因）。每条警告依然是一个真实、可核查的历史模式——一个附带证据的问题，绝不是编辑遗漏的证明。**在选择启用之前，先运行 [`dowsing backtest`](#backtest)**——该研究在各仓库之间的散布很宽（每仓库 0.68× 到 3.45×），而唯一要紧的比值，是你自己历史上的那一个。

**复杂度实测。** 每个变更的 `.ts` / `.tsx` 都会在两个版本上分别读取并重新解析，因此这个差值与谁改的无关。参见[实测改善效果](../guide/closing-the-loop)。

---

## backtest

在**这个仓库自己的历史**上测量共变更警告的 precision，让选择启用与否的决定基于你的数据，而不是 8 个仓库的中位数。

```bash
dowsing backtest
dowsing backtest --min-confidence 0.6 --min-shared 5 --json
```

| 选项                   | 默认值 | 说明                       |
| ---------------------- | ------ | -------------------------- |
| `--replay <n>`         | 1000   | 从历史末尾重放的变更单位数 |
| `--follow-up <n>`      | 20     | 以变更单位计的跟进窗口     |
| `--min-confidence <n>` | 0.75   | 警告阈值覆盖               |
| `--min-shared <n>`     | 8      | 警告阈值覆盖               |

它用 `diff --co-change` 所用的同一套选择逻辑重放你的历史：在每个变更单位上触发当时本应显示的警告，然后检查同一作者是否在跟进窗口内编辑了被点名的伙伴文件——并与匹配的 cold 对照组对比。判定是一个启发式（沿用研究的分仓库合格线：比值 ≥ 2 且 precision ≥ 0.4，且至少 20 个触发点）；只有当你自己的历史越过这条线时，它才会建议选择启用。相对已发表研究的简化（没有伙伴存活检查；简化的对照匹配）都写在源码里，而且其偏向是对警告不利，而不是有利。

---

## 配置文件

以上这些都可以固定在 `dowsing.config.ts` 里，不必每次传。优先级是 **CLI 参数 > 配置文件 > 默认值**。

```ts
import { defineConfig } from "dowsing";

export default defineConfig({
  window: 1000,
  complexity: "cognitive",
  coupling: { minDegree: 0.3, minShared: 5 },
  health: { thresholds: { cognitive: 15 }, weights: { "large-file": 1.5 } },
  check: { minFileHealth: 4, maxHiddenCoupling: 0 },
  diff: {
    coChange: { minConfidence: 0.6, minShared: 5, limit: 3 },
    // 刻意分开演化的配对——不再被标记
    ignoreCoChangePairs: [["admin/src/api.ts", "customer/src/api.ts"]],
  },
});
```

查找顺序为 `dowsing.config.ts` → `.mts` → `.mjs` → `.js`，也可以用 `--config <path>` 明确指定。TypeScript 可以直接读取（Node 22.18+ 会剥离类型），无需构建步骤。

未知的键会直接报错，而不是被悄悄忽略——「以为设置了、其实没生效」的阈值比启动失败更有害。
