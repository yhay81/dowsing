---
layout: home

hero:
  name: dowsing
  text: 找出修哪里最划算
  tagline: 面向 TypeScript monorepo 的行为式代码分析。它把 git 历史与代码结构交叉起来，只指出少数值得你花时间的地方。
  actions:
    - theme: brand
      text: 开始使用
      link: /zh/guide/quick-start
    - theme: alt
      text: dowsing 是什么
      link: /zh/guide/what-is-dowsing
    - theme: alt
      text: GitHub
      link: https://github.com/yhay81/dowsing

features:
  - title: 前提是你修不完
    details: 静态分析给你成千上万条权重相同的告警。dowsing 只挑出既改动频繁又复杂的代码并排序。复杂但没人碰的代码不会被提出来——修它没有回报。
  - title: monorepo 与包边界是一等公民
    details: 它直接读取 pnpm / bun / npm / yarn workspaces 与 Turborepo / Nx / Vite+，在包依赖图之上做分析。正因如此，它能发现那些彼此没有依赖、却总是一起改动的包。
  - title: 所有公式都是公开的
    details: Code Health 分数可以拆解到「哪个坏味道扣了几分」，你可以手工复算。阈值与权重都被明确标注为假设，并且可以按仓库校准。
  - title: 验证改动频率是否真实
    details: git 的行级 diff 无法判断语义是否变化。dowsing 比对每个版本的 AST，把真实修改与重命名、格式化、仅改注释区分开。
  - title: 为编码代理而生
    details: 一页 --help 就是全部接口，每个命令都能输出 JSON，可选的 Agent Skill 教代理怎么读这些数字。无需注册 MCP 服务器。
  - title: 实测是否真的有效
    details: dowsing diff 会在前后两个版本上重新测量，报告复杂度实际移动了多少——人写的提交、代理的重构、CI 里的 PR 都适用。是实测，不是预测。
---

## 三十秒上手

```bash
npx dowsing analyze
```

在一个有 git 历史的 TypeScript monorepo 中运行。你会得到 hotspot 排名、各包风险，以及隐藏耦合。无需任何配置。

```
⚠ Top hotspots (complexity=loc):
┌───┬────────────────────────────────┬───────┬────────┬────────┬─────────┐
│ # │ file                           │ score │   freq │     cx │ commits │
├───┼────────────────────────────────┼───────┼────────┼────────┼─────────┤
│ 1 │ services/api/src/runtime.ts    │ 0.999 │ 100pct │ 100pct │     255 │
│ 2 │ services/api/tests/db/…test.ts │ 0.997 │ 100pct │ 100pct │     128 │
└───┴────────────────────────────────┴───────┴────────┴────────┴─────────┘

🔗 Hidden coupling — 没有依赖却总是一起改动的包 (1):
│ @acme/admin-web │ @acme/customer-web │ 33% │ 91 │ hidden ⚠ │
```

## 有何不同

开创这一领域的是 [CodeScene](https://codescene.com/)。dowsing 保留了它的核心洞察——**并非所有代码都等价**——并瞄准通用工具在结构上薄弱的地方。

|              | CodeScene          | dowsing                            |
| ------------ | ------------------ | ---------------------------------- |
| monorepo     | 作为文件夹后期适配 | **包依赖图是一等公民**             |
| 分数依据     | 公式与阈值不公开   | **完全公开，可手工复算**           |
| 改动频率质量 | 承认重命名会夸大   | **用 AST 比对剔除虚假 churn**      |
| bus factor   | 仓库级或文件级     | **按包计算**                       |
| 修复         | 只给建议           | **实际修改、验证、并实测改善幅度** |
| 语言支持     | 39 种              | 仅 TS/TSX——优势正来自于此          |
| 价格         | 收费，按活跃作者计 | MIT                                |

如果你的代码库跨越多种语言，CodeScene 更合适。dowsing 用广度换取了在 TypeScript monorepo 上的精度。
