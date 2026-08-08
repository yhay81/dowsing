# dowsing

## 0.3.1

### Patch Changes

- 60491d5: Attach a provenance attestation when publishing.

  0.3.0 was the first release actually published by CI, and it confirmed that the
  OIDC path works — the registry records it as published by a trusted publisher.
  It also showed that provenance is **not** attached on its own: `npm publish`
  only generates an attestation when it is asked to, and changesets does not pass
  `--provenance`. `publishConfig.provenance` asks for it from the manifest, so it
  applies however publish is invoked.

  `release.yml` has claimed provenance since it was written; this makes the claim
  true from the next release onwards. 0.2.0 (published by hand to bootstrap the
  trusted publisher) and 0.3.0 have no attestation and cannot gain one
  retroactively.

## 0.3.0

### Minor Changes

- 707982c: Add decomposed change-pattern metrics: `files[].changePattern` (activeDeciles, coChangedFilesMedian, partnerPackages, crossPackageShare, largeCommitShare) and repo-level `changeContext` in the report JSON. Each is a plain count, share, or median judged independently against the repo context — deliberately no composite score, and no calendar units: chronicity is measured in repository-intrinsic time (occupancy of equal-count slices of the window's commit sequence), so repositories of different speeds compare. `--help` documents how agents should read each axis. Exclusions mirror churn; co-change medians skip large changesets like coupling does.
- d9e8bd9: The hotspots table is now ordered by change frequency, with decomposed columns (occupied slices, recency, co-change median, dependents) and size (loc) shown as a cost — not multiplied into a rank. The composite score failed its own falsification harness and survives only as a trailing column and unchanged JSON field; JSON ordering is untouched.
- 0cbd3e7: Add the file-level blast radius: `files[].graph` reports `dependents` (files importing this one), `typeOnlyDependents` (compile-time-only exposure), `transitiveDependents` (the ripple upper bound through imports) and `dependencies`, computed by static import resolution over the existing oxc scan — no type checker required. Resolution misses (tsconfig aliases, dynamic imports) are counted in the report-level `fileGraph.unresolvedImports` rather than guessed at.
- 707982c: The default analysis window is now the last 1000 qualifying change units instead of "12 months ago" — measured in the repository's own clock, so fast and slow repositories compare. Resize with `--window <n>` (or `window` in the config file). Calendar windowing stays as a first-class second mode: use `--since`/`--until` when the question is date-anchored ("since the release", point-in-time evaluation). `meta.git` now carries `since: string | null` plus `windowCommits: number | null` so the mode is visible in the output. `changePattern` also gains `recencyIndex`: qualifying change units since the file's last change (0 = the newest commit) — the intrinsic replacement for "recently touched".
- 707982c: Detect release-automation churn. `--verify-churn` gains a `value-only` verdict: a revision whose structure and identifier names are unchanged and only literal values differ (version strings, build stamps) no longer counts toward `effectiveCommits`, and appears as `"value-only"` in `churnVerification.breakdown`. A perpetually re-bumped generated-value file — storybook's `versions.ts` topped every churn ranking this way — now collapses to a tiny `effectiveRatio` with the reason visible. Template-literal text is now part of the AST fingerprint too (previously a template-only edit was misclassified as `format-only`). Bot exclusion additionally catches bracket-less machine accounts: names ending in a standalone `-bot`/`_bot`/`.bot` token and emails whose local part ends in `-bot`/`-robot` (observed: storybook-bot, Angular Robot), while substring matches stay excluded on purpose (`stevenprobot@gmail.com` is a person).

### Patch Changes

- f89bbb0: Stop the HTML report from carrying email addresses, and make `.dowsing/` ignore itself.

  - **`dowsing report`** embeds the analysis as JSON so the file is self-contained
    and shareable. The tables only ever showed the local part of an address, but
    the embedded payload carried the full address of the main developer of _every_
    file, so opening the report in a text editor produced the contributor list.
    Addresses in the payload are now reduced to the same local part the tables
    show. `findings[].evidence` is matched on shape rather than key name, so a
    finding added later cannot reintroduce the leak. `.dowsing/dowsing.json` is
    unchanged — it stays in the repository being analysed.
  - **`.dowsing/` now contains a `.gitignore`** that ignores itself. dowsing writes
    into the repository it analyses, and without this the first run left an
    untracked directory in the user's `git status` — noise at best, and a
    multi-megabyte cache committed by `git add .` at worst. An existing
    `.gitignore` is never overwritten, and a `--out` path outside `.dowsing/`
    is left alone.
  - **`dowsing init`** used to print "already up to date" and change nothing when
    the section's closing marker was missing, leaving the file broken while
    reporting success. It now fails with a message naming the file, rather than
    guessing where a damaged block ends.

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
