---
description: "质量门禁、PR 评论与 Code Scanning"
---

# CI 集成

## 首要前提：`fetch-depth: 0`

::: danger 忘了这个，一切都会坏掉
dowsing 从 git 历史计算改动频率。CI 的检出默认是浅克隆，所以你必须显式要求完整历史。dowsing 检测到浅克隆时会警告，但它打印的数字不可信。
:::

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
```

dowsing 只读取你的 git 历史与 TypeScript 源码。它**不需要**仓库的 `node_modules`，所以安装依赖这一步可以完全跳过。

## 质量门禁

```bash
dowsing check --min-file-health 3
```

有违规时以退出码 1 结束。

### 默认什么都不检查

只有你显式指定的阈值才会被执行。

```bash
dowsing check          # → 什么都不检查，总是成功
```

这是刻意的。**第一天就把仓库变红的门禁不会被修复——它会被关掉。** 先测量现状，从今天能通过的水平起步，随着改善逐步收紧。

### 可用的阈值

| 选项                        | 含义                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------- |
| `--min-file-health <n>`     | 文件 health 下限                                                                       |
| `--min-package-health <n>`  | 包 health 下限                                                                         |
| `--max-hotspot <n>`         | 旧合成 hotspot 分数的上限（0–1）——[已降级的指标](/zh/metrics/validation)，为延续性保留 |
| `--min-bus-factor <n>`      | 包 bus factor 下限                                                                     |
| `--max-hidden-coupling <n>` | 隐藏耦合数量上限                                                                       |

违规会连同原因一起显示。

```
✗ 1 violation (1 rule checked)
┌─────────────────┬──────────────────────────┬────────┬───────────┐
│ rule            │ target                   │ actual │ threshold │
├─────────────────┼──────────────────────────┼────────┼───────────┤
│ min-file-health │ src/ast/metrics.ts       │    4.5 │         5 │
└─────────────────┴──────────────────────────┴────────┴───────────┘
```

## PR 的风险评估

```bash
dowsing diff origin/main --co-change --markdown
```

以 Markdown 报告**这个 PR 可能漏掉了什么、以及它踩到了什么样的高风险区域**。共变更双子警告（用 `--co-change` 选择启用）排在最前——当 PR 修改的文件有历史共变更伙伴未被触及时，每条警告都附上共享提交数与让它可以核实的证据提交：

```markdown
## dowsing — 风险评估

`origin/main...HEAD`: 21 个文件变更，其中 16 个被分析，涉及 4 个包

### 🔗 通常与这些文件一起改动、但本 PR 未触及

历史，而非判定：每一行都是一个附带支撑提交的可证伪主张。若某个配对
是刻意分开演化的，把它加进 `dowsing.config.ts` 的
`diff.ignoreCoChangePairs`，它就再也不会被标记。

- 本 PR 修改了 `admin-web/src/lib/server-api.ts`，却没有修改
  `customer-web/src/lib/server-api.ts`——在 `admin-web/src/lib/server-api.ts`
  最近 45 次有效变更中，有 **41 次**两者在同一提交中一起变动（91%）。
  两个包之间**没有依赖边**——除了历史，没有任何东西连接它们。
  最近几次：`3f21ab90`（2026-05-02）、`b7c44e12`（2026-04-19）、
  `91d0f3aa`（2026-03-30）。它未必需要修改——值得看一眼。

> **它触及了 7 个 hotspot。** 这些地方改动频繁且复杂——请重点评审。

| file                             | hotspot | health | commits | lines |
| -------------------------------- | ------: | -----: | ------: | ----: |
| `packages/core/src/report.ts` 🔥 |    0.96 |   10.0 |       6 |    76 |

### 🔗 通常会一起改动、但本次未被触及的包

| 已修改          | 未触及                 | 耦合度 | 共变更 |
| --------------- | ---------------------- | -----: | -----: |
| @acme/admin-web | **@acme/customer-web** |    33% |     91 |
```

双子警告只是建议性的，且默认关闭：[事前登记的有用性研究](/zh/metrics/validation)测得其信号仅为对照组的约 1.26 倍、未达合格线，因此需要选择启用。每次运行至多三条，没有遗漏时不出现，且从不影响退出码——`diff` 是评论，`check` 才是门禁。

::: tip 它不判断修改是否正确
dowsing 不是 linter。它从不说「这个修改是错的」。它呈现历史对你踩到之处的了解，请你确认。即便某个常见的共变更伙伴这次没被触及，它也会补上「这不一定需要修改」——共变更警告是一个历史事实，不是被检出的错误。
:::

## GitHub Code Scanning (SARIF)

```bash
dowsing check --sarif dowsing.sarif
```

```yaml
- uses: github/codeql-action/upload-sarif@v4
  with:
    sarif_file: dowsing.sarif
    category: dowsing
```

### 它刻意不输出全部

SARIF 输出仅限于 **findings（多个指标重叠之处）与阈值违规**。

把每一个坏味道都列成告警会产生数千条——正是 dowsing 想避免的噪声。它只提出多个指标重叠的少数几处，附上证据，其余保持沉默。dowsing 不是静态分析 linter 的替代品。

分析条件（时间窗口、排除计数、是否浅克隆）保留在 `properties` 中，所以你随时可以知道结果基于什么。

## 模板

[templates/github-actions/](https://github.com/yhay81/dowsing/tree/main/templates/github-actions) 提供了两个。

| 文件                | 用途                     |
| ------------------- | ------------------------ |
| `dowsing-pr.yml`    | 在 PR 上评论风险评估     |
| `dowsing-check.yml` | 质量门禁 + Code Scanning |

可以直接复制使用。里面也写了如何选择阈值。

## 在 monorepo 上的耗时

参考值——3,920 个提交、40 个包、2,238 个文件：

| 命令                     | 耗时     |
| ------------------------ | -------- |
| `analyze`                | 约 7 秒  |
| `analyze --verify-churn` | 约 12 秒 |
| `diff`                   | 约 8 秒  |

完全在 CI 可以承受的范围内。
