# dowse

## 0.1.0

### Minor Changes

- 59652a9: 最初の公開リリース (0.1.0)。

  TypeScript モノレポ向けの振る舞いベースコード分析。hotspot（変更頻度 × 複雑度）、
  change coupling とその隠れた結合、偽 churn の AST 検証、Code Health、bus factor、
  MCP サーバ、CI ゲートを収録。

  `dowse.json` の `schemaVersion` は 0 のまま。閾値と重みはすべて仮説として
  公開しており（docs/04-metrics.md）、実データで検証できるまで 1.0 にはしない。

### Patch Changes

- Updated dependencies [59652a9]
  - @dowse/core@0.1.0
  - @dowse/agent@0.1.0
  - @dowse/mcp@0.1.0
