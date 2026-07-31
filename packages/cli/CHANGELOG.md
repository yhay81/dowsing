# dowsing

## 0.2.0

### Minor Changes

- c005845: `dowse` から `dowsing` へ改称した。

  `dowse` は npm の類似名ブロック（`bowser` / `jose` / `vows` に似ていると判定）で
  publish できなかった。5 文字と短いほど無関係な既存パッケージと衝突するため、
  意味を保ったまま長い語に寄せている。

  - パッケージ名: `dowse` → `dowsing`（`@dowse/core` は統合済みで廃止）
  - コマンド: `dowsing`
  - 出力先: `.dowse/dowse.json` → `.dowsing/dowsing.json`、キャッシュは `.dowsing/cache`
  - 設定ファイル: `dowse.config.ts` → `dowsing.config.ts`
  - SARIF の rule id: `dowse/hotspot` → `dowsing/hotspot`
  - ドキュメント: https://dowsing.yhay81.com
  - Agent Skill: `skills/dowsing/`

  まだ誰も使っていないため後方互換は取っていない。

- c005845: `@dowse/core` を `dowse` に統合し、公開パッケージを 1 つにした。

  エンジンを別パッケージに分けていたのは MCP サーバと agent パッケージが同じものを
  共有していたためで、両方を削除した時点で分割の理由が消えていた。解析エンジンは
  `src/core/` の内部モジュールとして残る（レイヤの境界は保つが、公開 API ではない）。

  `@dowse/core` を直接依存していた場合は `dowse` に移してください。ただし公開している
  のは設定ファイル用の `defineConfig` だけで、解析 API は公開面から外しました。
  消費者は CLI と `--json` を使ってください。

## 0.1.0

### Minor Changes

- 設定ファイルを実装し、エージェントへの流入経路を増やした。

  - **追加**: `dowsing.config.ts`（`.mts` / `.mjs` / `.js`）。docs にあるのに未実装だった穴を塞いだ。
    期間・複雑度プロキシ・coupling の閾値・health の閾値と重み・`check` の品質ゲートを
    ファイルに固定できる。優先順位は **CLI フラグ > 設定ファイル > 既定値**。
    TS は Node の型ストリップでそのまま読むのでビルド手順は要らない。
    **知らないキーはエラー**にする（設定したつもりで効いていない状態のほうが有害）。
    型付けのために `dowsing` から `defineConfig` をエクスポートした。
  - **追加**: `dowsing init`。`AGENTS.md` に dowsing の使い方を追記する。skill は入れた人の
    ホストにしか届かないが、`AGENTS.md` はリポジトリに乗って伝播し、そこで作業する
    あらゆるホストのエージェントが読む。何度実行しても増えない。
  - **変更**: PR コメント・HTML レポート・SARIF・CLI のフッタに載せる出典を**絶対 URL**に
    した（SARIF には `helpUri` も追加）。これらは dowsing を知らない相手が読む場所に届くので、
    出力そのものが入口になる。
  - **変更**: 想定内の失敗（設定ファイルの不備など）はスタックトレースではなく 1 行の
    メッセージと終了コード 1 で返す。
  - **変更**: Agent Skill を `skills/dowsing/` に移し、`gh skill install` が解決する標準的な
    配置にした。ルートに `plugin.json` と `.claude-plugin/plugin.json` を置いている。

- エージェント連携を CLI + Agent Skill に一本化し、解析結果をキャッシュするようにした。

  - **追加**: `dowsing --help` にエージェント向けの補足（前提・出力形式・終了コード・
    キャッシュ・数値の読み方）を足した。skill 側にフラグを書き写さなくて済むので、
    CLI の変更で skill が陳腐化しない。`--agent-help` のような独自フラグは慣習として
    存在せず、エージェントの反射は `--help` なので、そちらに集約した。
  - **追加**: `.dowsing/cache` による解析結果のキャッシュ。キーは HEAD + 作業ツリーの状態 +
    解析オプション。`--refresh` で測り直し、`--no-cache` で無効化。キャッシュを使った場合は
    stderr に必ず表示する。
  - **追加**: `dowsing diff` が base と head の両方でファイルを測り直し、複雑度の差分を出す。
    変更の出どころを問わないので、人間の変更でも CI の PR でも同じように測れる。
  - **削除**: `dowsing fix` / `dowsing diagnose` と `@dowsing/agent`。dowsing を呼ぶのはたいてい
    エージェントであり、その内側でさらに別のエージェントを起動する構図が逆立ちしていた。
    残す価値のあった効果の実測は `dowsing diff` に移した。
  - **削除**: `dowsing mcp` と `@dowsing/mcp`。tool が CLI サブコマンドと 1:1 で、
    唯一の実利だった in-process キャッシュは上記のディスクキャッシュで置き換わった。

  この結果、CLI から LLM 依存が消え、`ANTHROPIC_API_KEY` も Claude Code も要らなくなった。
  dowsing は git 履歴と TypeScript のソースだけを読む決定的なツールになった。

- b0464f9: 最初の公開リリース (0.1.0)。

  TypeScript モノレポ向けの振る舞いベースコード分析。hotspot（変更頻度 × 複雑度）、
  change coupling とその隠れた結合、偽 churn の AST 検証、Code Health、bus factor、
  CI ゲート（`check` / `diff`）を収録。`diff` は変更前後の複雑度を実測する。
  解析結果は `.dowsing/cache` に残り、同じ HEAD・同じ設定なら再解析しない。

  エージェント連携は CLI + Agent Skill で行う。インターフェースの正本は `dowsing --help`。

  `dowsing.json` の `schemaVersion` は 0 のまま。閾値と重みはすべて仮説として
  公開しており（docs/04-metrics.md）、実データで検証できるまで 1.0 にはしない。

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies [b0464f9]
  - @dowsing/core@0.1.0
