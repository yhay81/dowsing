---
description: "分析结果的结构"
---

# dowsing.json 结构

`dowsing analyze` 把结果写入 `.dowsing/dowsing.json`。CLI 显示、HTML 报告与 CI 集成**全都消费这一个文件**——因此无需重新分析就能得到多种输出。

结构用 [zod](https://zod.dev/) 定义，并在**每次写出时自我校验**：输出即结构。

::: warning schemaVersion 为 0 期间没有兼容性保证
字段可能在没有预告的情况下增加或变更。在它稳定之前，把它接入自动化时请谨慎。
:::

## 整体形状

```ts
{
  schemaVersion: 0,
  meta: { ... },          // 生成时间、git 窗口、排除计数
  workspace: { ... },     // 包列表与检出的工具
  files: [ ... ],         // 按 hotspot 分数降序
  packages: [ ... ],      // 按 hotspotSum 降序
  packageGraph: { ... },  // 声明的依赖 + 实际的 import
  coupling: { ... },      // 变更耦合（无 git 历史时为 null）
  changeContext: { ... }, // 判断 files[].changePattern 的上下文（无 git 历史时为 null）
  fileGraph: { ... },     // files[].graph 的 import 解析诊断
  findings: [ ... ],      // 合成洞察，按 severity 降序
  authors: [ ... ],       // 贡献者，已做 mailmap 归一与 bot 剔除
  config: { ... }         // 所用的公式、阈值与权重
}
```

## meta

```ts
{
  generatedAt: string,      // ISO 8601
  repoRoot: string,
  toolVersion: string,
  git: {
    since: string | null,      // calendar mode only
    until: string | null,
    windowCommits: number | null, // intrinsic window (default mode): last N change units
    commitCount: number,    // 排除之后
    shallow: boolean,       // 为 true 时不要相信结果
    exclusions: {
      merges: number,
      bots: number,
      formatOnly: number,
      ignoreRevs: number,
      largeChangesets: number   // 只从耦合中排除，churn 中保留
    }
  } | null                  // 没有 git 历史时为 null
}
```

排除计数总是包含在内，因为**一个你看不出范围的数字，是无法据以行动的**。

## files[]

```ts
{
  path: string,             // 相对仓库根目录，posix 风格
  package: string | null,
  lines: number,
  loc: number,              // 有效行数，剔除注释与空行
  complexity: {
    cyclomatic: number,     // 文件合计
    cyclomaticMax: number,  // 最复杂的函数
    cognitive: number,
    cognitiveMax: number
  },
  churn: {
    commits: number,
    authors: number,
    addedLines: number,
    deletedLines: number,
    firstSeen: string,
    lastChanged: string
  } | null,
  changePattern: {          // 分解后的变更模式——刻意不设合成分数；
                            // 各数值需对照报告根部的 changeContext 判断
    activeDeciles: number,              // 窗口提交序列的等量切片（仓库固有
                                        // 时间）中，该文件有变更的切片数
    recencyIndex: number,               // 自上次变更以来经过的变更单位数
    coChangedFilesMedian: number | null,// 同一提交中其他文件数的中位数
    partnerPackages: number,            // 共同变更的其他包的去重数
    crossPackageShare: number | null,   // 同时触及其他包的提交占比
    largeCommitShare: number            // 属于超大 changeset 的提交占比
  } | null,
  graph: {                  // 文件级爆炸半径，来自静态 import 解析
                            // （不需要 git，也不需要类型检查器）
    dependents: number,                 // 直接 import 本文件的文件数
    typeOnlyDependents: number,         // 其中仅 type-only import 的文件数
    transitiveDependents: number,       // 经 import 可达的文件数（波及上限）
    dependencies: number                // 已解析的出向依赖数
  },
  hotspot: {
    score: number,          // rank(freq) × rank(complexity)
    components: {
      changeFrequency: number,   // 原始值
      complexity: number,        // 原始值
      frequencyRank: number,     // 百分位
      complexityRank: number,
      frequencyMinmax: number,   // 同时保留 min-max 归一化
      complexityMinmax: number
    }
  },
  churnVerification: {      // 仅在 --verify-churn 时存在
    rawCommits: number,
    effectiveCommits: number,
    effectiveRatio: number,
    breakdown: {
      changed: number,
      "rename-only": number,
      "format-only": number,
      "value-only": number,  // 仅字面量值变化（版本 bump）
      identical: number,
      unknown: number
    }
  } | null,
  health: {
    score: number,          // 1.0–10.0
    smells: [{
      kind: "complex-method" | "high-cognitive-complexity"
          | "large-file" | "many-arguments",
      severity: number,     // 0–1
      penalty: number,      // 这个坏味道扣掉的分数
      value: number,        // 实测值
      threshold: number,
      locations: string[],  // 函数名与行号
      explanation: string   // 为什么是问题
    }],
    locBaselineScore: number,  // 只用 LoC 会得到的分数
    baselineDelta: number      // score − locBaselineScore
  },
  ownership: {
    mainDeveloper: string | null,   // 按新增行数
    mainDeveloperShare: number,
    minorContributors: number,      // ownership < 5%
    contributors: number
  } | null
}
```

`hotspot.components` 保留原始值与两种归一化，是为了让**你可以手工复算这个分数**。

## packages[]

```ts
{
  package: string,
  files: number,
  loc: number,
  churnCommits: number,
  hotspotSum: number,
  hotspotLocWeighted: number,
  health: number | null,          // LoC 加权平均
  busFactor: {
    busFactor: number,
    files: number,
    orphanedRatio: number,
    keyDevelopers: [{ email: string, ownedFiles: number }]
  } | null
}
```

## packageGraph

```ts
{
  nodes: string[],
  edges: [{
    from: string,
    to: string,
    declared: boolean,        // 在 package.json 中声明
    imported: boolean,        // 实际被 import
    importingFiles: number,
    typeOnly: boolean         // 全部是 type-only import
  }]
}
```

`declared && !imported` 是无用依赖；`!declared && imported` 是幽灵依赖。

## coupling

```ts
{
  filters: {                  // 应用的过滤条件——公式透明性
    minRevisions: number,
    minShared: number,
    minDegree: number,
    maxChangesetSize: number,
    limit: number
  },
  excludedLargeChangesets: number,
  files: [{ a, b, shared, revisionsA, revisionsB,
            degree, confidenceAtoB, confidenceBtoA }],
  packages: [{ ...同上,
    kind: "hidden" | "type-only" | "declared-only" | "obvious",
    dependencyDirection: "a->b" | "b->a" | "both" | null
  }]
} | null
```

## changeContext

用于判断 `files[].changePattern` 的仓库级上下文。刻意不设合成分数：每个文件的
数值只有对照这些基线才有意义（共同变更中位数为 3，在仓库自身中位数是 1 和是 9
时含义完全不同）。时间用**仓库固有的时钟**（提交序列中的位置）而非日历来度量——
绝对时间间隔在速度不同的仓库之间不可比。

```ts
{
  decileCount: number,               // 固有时间切片数: min(10, 提交数)
  repoCoChangedFilesMedian: number,  // 每次提交共同变更文件数的中位数
  commits: number,                   // 窗口内的合格提交数
  largeChangesets: number            // 从共同变更中位数计算中排除的数量
} | null
```

## findings[]

```ts
{
  kind: "hotspot-file" | "hidden-coupling" | "hotspot-package"
      | "bus-factor" | "unhealthy-package" | "unused-dependency",
  target: string,
  severity: number,
  summary: string,
  evidence: Record<string, string | number>   // 背后的数字
}
```

`evidence` 总是携带分数的依据。**没有依据的 finding 不会被输出。**

## config

```ts
{
  complexity: "loc" | "cyclomatic" | "cognitive",
  healthThresholds: { cyclomatic, cognitive, fileLoc, arguments },
  healthWeights: Record<string, number>
}
```

阈值与权重是输出的一部分，这样**复现这个分数所需的一切都在文件里**。

## 示例

```bash
dowsing analyze --json | jq '.files[0:5] | .[] | {path, score: .hotspot.score}'
```

```bash
# health 最低的十个
dowsing analyze --json | jq '[.files[] | {path, health: .health.score}] | sort_by(.health) | .[0:10]'
```
