---
layout: home

hero:
  name: dowsing
  text: 只有 git 历史才知道的事
  tagline: 面向 TypeScript monorepo 的行为式代码分析。它透过 AST 的镜头读取你的 git 历史——哪些文件没有任何 import 却总是一起改动、这次改动漏掉了其中哪一个，以及改动实际让复杂度移动了多少。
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
  - title: 捕捉任何工具都看不见的耦合
    details: 被复制的双子文件、暗含的协议、总是同步变动的配置——它们都没有 import 边，所以 grep、模块图和 nx affected 对它们全都是盲的。当你只改了一边而漏掉另一边时，dowsing diff --co-change 会发出警告，并附上过去的提交作为证据——可选启用，因为它自己的事前登记研究表明信号偏弱，而这些数字全部公开。
  - title: 动手之前，符号级的爆炸半径
    details: dowsing impact 把一个文件的影响面按 export 拆解——哪个名字被多少文件导入、其中多少是仅类型导入（只有编译期暴露）、哪些 barrel 把它继续转发出去。这是「如果你改动它」的暴露面，不是「你会去改它」的预测。
  - title: monorepo 与包边界是一等公民
    details: 它直接读取 pnpm / bun / npm / yarn workspaces 与 Turborepo / Nx / Vite+，在包依赖图之上做分析。正因如此，它能发现那些彼此没有依赖、却总是一起改动的包。
  - title: 验证改动频率是否真实
    details: git 的行级 diff 无法判断语义是否变化。dowsing 比对每个版本的 AST，把真实修改与重命名、重新格式化、版本号变动、仅改注释的 churn 区分开。
  - title: 检验自己的建议，输了就明说
    details: 最初的 hotspot 分数被放进事前登记的证伪评测，没能胜过它自己的 churn 输入——所以 dowsing 不再兜售合成分数。每一个公式，连同每一个负面结果，都是公开的。
  - title: 为编码代理而生
    details: 一页 --help 就是全部接口，每个命令都能输出 JSON，可选的 Agent Skill 教代理怎么读这些数字——以及不该据此主张什么。无需注册 MCP 服务器。
---

## 三十秒上手

```bash
npx dowsing diff origin/main --co-change
```

在一个有 git 历史的 TypeScript 仓库中运行。无需任何配置。

```
🔗 通常与这些文件一起改动、但本次未被触及：
  admin-web/src/lib/server-api.ts → customer-web/src/lib/server-api.ts
    （最近 45 次变更中一起出现 41 次，91%，无依赖边）
    例: 3f21ab90 2026-05-02, b7c44e12 2026-04-19, 91d0f3aa 2026-03-30

📉 复杂度实测（base → head）:
  cognitive -41 / cyclomatic -18 / LoC -212
```

每条警告都是一个可证伪的主张，附上支撑它的提交——从来不是分数。每次运行至多三条，没有遗漏时保持沉默，绝不让构建失败；在 `dowsing.config.ts` 里静音过一次的配对，就一直保持静音。双子警告依据它自己的证据而成为可选项：[事前登记的研究](/zh/metrics/validation)发现信号弱于事先冻结的合格线，因此 dowsing 把它们作为可核查的历史来呈现，而不是当作编辑遗漏的检测。

## 有何不同

开创这一领域的是 [CodeScene](https://codescene.com/)。dowsing 保留了它的核心洞察——**并非所有代码都等价**——并瞄准通用工具在结构上薄弱的地方。

|              | CodeScene          | dowsing                              |
| ------------ | ------------------ | ------------------------------------ |
| monorepo     | 作为文件夹后期适配 | **包依赖图是一等公民**               |
| 分数依据     | 公式与阈值不公开   | **完全公开——包括负面结果**           |
| 改动频率质量 | 承认重命名会夸大   | **用 AST 比对剔除虚假 churn**        |
| 符号影响面   | 未建模             | **基于 TS 模块的按 export 爆炸半径** |
| 编辑遗漏     | 未建模             | **附证据提交的共变更双子警告**       |
| 语言支持     | 39 种              | 仅 TS/TSX——优势正来自于此            |
| 价格         | 收费，按活跃作者计 | MIT                                  |

如果你的代码库跨越多种语言，CodeScene 更合适。dowsing 用广度换取了在 TypeScript monorepo 上的精度。
