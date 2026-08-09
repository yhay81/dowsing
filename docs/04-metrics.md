# 04. メトリクスカタログ（dowsing が実装する指標）

> [02-foundations.md](./02-foundations.md) の学術定義を踏まえ、**dowsing が実際に採用する式・閾値・出力**を確定する。原則「すべての式を公開し、すべてのスコアを分解表示できる」。

## 設計原則

- **透明性**: 各スコアは構成要素に分解して表示できる（例: hotspot score = churn × complexity の内訳）。
- **設定可能**: 閾値・期間・複雑度プロキシは設定で変更でき、デフォルトは明示する。
- **粒度の階層**: `function → file → package → workspace` の4階層で集約する。**package 粒度が dowsing の差別化の主役**。
- **正直さ**: 閾値は「仮説」であり校正対象であることを UI/出力に明記する。

## 集約の階層モデル

```
workspace (モノレポ全体)
└── package (pnpm/npm/yarn workspace, Nx project, Turborepo package)
    └── file (.ts/.tsx)
        └── function/method
```

- 多くのメトリクスは file 粒度で計算し、**LoC 重み付き平均**で package / workspace へ集約（CodeScene の Code Health 集約に倣う）。
- coupling と knowledge は file 粒度と **package 粒度の両方**で計算する。

---

## A. 複雑度メトリクス（静的・スナップショット）

| 指標                      | 採用                          | 実装方針                                                                         |
| ------------------------- | ----------------------------- | -------------------------------------------------------------------------------- |
| **LoC**（実効行数）       | ✅ デフォルトの複雑度プロキシ | コメント/空行除去。hotspot ランキングの既定                                      |
| **Cyclomatic Complexity** | ✅                            | 自前実装（決定点 +1）。ESLint complexity 相当。classic/modified 切替             |
| **Cognitive Complexity**  | ✅ 推奨指標                   | `eslint-plugin-sonarjs` のロジックを再利用（自前ゼロ実装しない）。理解時間の代理 |
| **字下げ複雑度**          | ⭕ オプション                 | 言語非依存・高速。trend 計算で歴史バージョンに使うと安価                         |
| **Halstead / MI**         | △ 補助のみ                    | FTA 等で取得。**品質ゲートにしない**。分布(p90,max)で見る                        |

**複雑度プロキシの選択（設定）**: `--complexity=loc|cyclomatic|cognitive`。デフォルトは `loc`（高速・言語非依存・ランキング用）。深掘り時に `cognitive`。

---

## B. Hotspot（変更頻度 × 複雑度）

```
change_frequency(f) = 期間内に f を変更したコミット数（マージ/bot/整形コミット除外後）
complexity(f)       = 選択した複雑度プロキシ（既定 LoC）
hotspot_score(f)    = normalize(change_frequency) × normalize(complexity)
```

- **normalize**: ランク正規化（パーセンタイル）または min-max。両方を内訳として保持し、可視化で「面積=複雑度・色=頻度」を再現できるようにする。
- **期間**: 既定は固有時間窓（直近 1000 変更単位、`--window`）。日付が主語の問いには `--since`/`--until` のカレンダーモード（§B-2）。
- **package 集約**: `hotspot_score(pkg) = Σ_{f ∈ pkg} hotspot_score(f)`、または LoC 重み平均（両方出す）。
- **出力**: ファイル/パッケージのランキング表 ＋ circle packing。

---

## B-2. Change pattern — decomposed, agent-judged (2026-08-01)

Implemented in `packages/cli/src/core/metrics/change-pattern.ts`, emitted as
`files[].changePattern` + `changeContext` in the report JSON.

**Design rule.** No composite score, no weights. The decision-value study
([docs/11](./11-validation-methodology.md), addendum) showed that multiplying
factors into one ranking added nothing over its own inputs; the response is
decomposition: every metric is a plain count, share, or median with units,
emitted independently, and **judgment is the consumer's job** — an AI agent
first of all (`--help` carries the reading guidance). Each number is a
sentence: "present in 9 of the 10 slices of the repo's recent history", "its
median change drags in 18 other files (repo median 1)".

**Time is repository-intrinsic — including the window.** Absolute intervals
(months, days) are not comparable across repositories — a repo shipping 50
commits a day and one shipping 5 a month do not share a clock; code time
passes when commits happen, not when the calendar turns. Two consequences,
both implemented:

- Chronicity is measured as occupancy of **equal-count slices of the
  window's commit sequence** (`decileCount = min(10, commits)`), and recency
  as **change units since the last touch** (`recencyIndex`).
- The **analysis window itself is the last 1000 qualifying change units** by
  default (`--window <n>` resizes). 1000 is a sample-size/resolution choice
  like the ten deciles, not a clock. **Calendar windowing (`--since` /
  `--until`) stays as a first-class second mode**, chosen per use case
  (2026-08-01 decision): intrinsic for "where does this codebase hurt" and
  cross-repository comparison; calendar when the _question_ is
  date-anchored — "what changed since the release / this quarter", team-memory
  horizons, and point-in-time evaluation (the decision-value harness needs
  date splits). Every metric computes identically in both modes and
  `meta.git` records which mode produced the numbers. Only the window
  boundary may be calendar-based — metric definitions never are.

| Field                  | Definition                                                                                                      | Reads as                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `activeDeciles`        | of the window's commit sequence split into `decileCount` equal slices, slices containing ≥1 commit to this file | 10/10 = it never settles (chronic); 1–2/10 with many commits = one burst       |
| `recencyIndex`         | qualifying change units landed since the file's last change (0 = newest commit)                                 | the intrinsic "recently touched"; grows as the repo moves on, not the calendar |
| `coChangedFilesMedian` | median count of OTHER files in the same commit, over the file's non-large commits                               | vs `repoCoChangedFilesMedian` (≈1): high = editing it forces shotgun edits     |
| `partnerPackages`      | distinct other packages among co-changed files                                                                  | many = the file sits across concerns                                           |
| `crossPackageShare`    | share of non-large commits that also touch another package                                                      | high = its package boundary does not contain the change                        |
| `largeCommitShare`     | share of the file's commits that were large changesets (excluded from the medians)                              | high = thin evidence for the other numbers                                     |

Exclusions are identical to churn (bots / format-only / ignore-revs), and
co-change metrics additionally skip large changesets, mirroring the coupling
policy ([09-pitfalls.md](./09-pitfalls.md) #1) — the skipped share is itself a
published number, per the transparency principle.

**Validation status (honest, as of 2026-08-01).**

- _Face validity_ (12-month probe on vite / nx / angular timelines): the
  chronic × amplified view surfaces different files than churn, with
  explainable meaning — vite's `plugins/worker.ts` (amp 5) over churn-king
  `config.ts` (amp 2, accretion-style solo changes); nx generator specs at
  amp 40–52 (regeneration coupling); angular's in-construction
  `forms/signals/*` cluster. Churn-top files with amp 0 (scaffolding CLIs,
  docs data) correctly drop out.
- _Test–retest stability_ (adjacent 12-month windows, files with ≥5 commits
  in both; vite / nx / angular): Spearman ≈ 0.45–0.49 for
  `coChangedFilesMedian`, ≈ 0.28–0.32 for `activeDeciles`; top-20 Jaccard
  0.00–0.33. **These are observations of the current window, not stable
  traits of files** — the amplification tail follows whatever subsystem is
  under construction right now. Claims must be phrased as "where entanglement
  is happening now", never "permanently problematic files". Note honestly:
  intrinsic-time deciles are no more year-over-year stable than calendar
  months were (0.28–0.32 vs 0.26–0.36); what the switch buys is
  cross-repository comparability and the removal of an arbitrary clock, not
  stability.
- _Predictive validity — measured, and negative (2026-08-01 v2 run)_: used
  **alone as predictive rankings**, none of the decomposed metrics beats
  churn or persistence on future rework (p3b30) or future shotgun-edit mass
  (p6wide) — every sign test fails (amp 0–2/8, chronic 2–5/8, dependents and
  transitive 0–1/8). Chronicity comes closest (p6wide OCap 0.446 vs churn
  0.460); amplification's own target outcome is best predicted by its
  trivial persistence (past wideness, OCap 0.588). **This confirms the
  framing, not a defect in it**: these are observations of the current
  window and exposure measures — a lightning rod, not a weather forecast —
  and the product must never present them as predictions. For "what will be
  worked on next", plain churn/persistence remains the honest recommendation
  the tool already surfaces.
- The TS-specific axis — symbol-level blast radius (files referencing each
  export) — **shipped 2026-08-09** as `dowsing impact` (§B-3): exact static
  counts needing no statistical validation, framed as exposure-if-changed
  only, never a prediction. The axis a language-agnostic competitor cannot
  compute.

---

## B-3. Clock-free metric inventory (what can be emitted, and status)

The complete menu of decomposed, calendar-free, agent-judged numbers this
project can produce, organised by data source. Constraints every entry
satisfies: one line of arithmetic (count / share / median / quantile
occupancy), no composite scores, no calendar units, judged against a repo
baseline in `changeContext`.

**1. Persistence of change** — from the commit sequence alone

| Metric           | One-line definition                                                        | Status                                                                                       |
| ---------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `activeDeciles`  | occupied slices of the window's commit-sequence split                      | **shipped**                                                                                  |
| `recencyIndex`   | change units since the file's last change                                  | **shipped**                                                                                  |
| touch-gap median | median CUs between consecutive touches of the file (its recurrence period) | candidate — partially redundant with deciles+commits; add only if agents ask for burst shape |
| span share       | (last touch idx − first touch idx) / window CUs                            | candidate — mostly covered by deciles                                                        |

**2. Entanglement** — from commit file-sets (who travels together)

| Metric                 | One-line definition                                                                                | Status                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `coChangedFilesMedian` | median other-files-per-commit for the file                                                         | **shipped**                                             |
| `partnerPackages`      | distinct other packages co-changed                                                                 | **shipped**                                             |
| `crossPackageShare`    | share of the file's commits crossing a package boundary                                            | **shipped**                                             |
| `largeCommitShare`     | share of commits excluded as large changesets (evidence-thinness flag)                             | **shipped**                                             |
| top-partner share      | co-changes with the most frequent partner / all co-changes — separates stable pairing from scatter | candidate — pairwise view already exists in §C coupling |

**3. Structure (TS-specific, snapshot — clock-free by nature)**

| Metric                    | One-line definition                                                                                                                                                                                                         | Status                                                                                                                                                                                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| file blast radius         | `files[].graph`: `dependents` / `typeOnlyDependents` (compile-time-only exposure) / `transitiveDependents` / `dependencies`, from static import resolution; misses counted in `fileGraph.unresolvedImports`                 | **shipped (2026-08-01)** — face-valid on dowsing itself (git/types.ts: 12 dependents all type-only, 38 transitive)                                                                                                                                                                                     |
| symbol-level blast radius | per-export referencing-file counts (which _symbol_ carries the reach): named importers split type-only vs value, namespace (`import * as`) importers counted as blanket references, named/star re-exporters as onward reach | **shipped (2026-08-09)** — `dowsing impact <file>` / core `computeSymbolImpacts`; oxc module-record entry names, same resolver as the file graph. Face-valid on dowsing itself (structure.ts: compareStructure 4 importers vs StructuralVerdict 3 all-type-only; both barrels visible as re-exporters) |
| boundary-leaked exports   | exported symbols referenced from other packages                                                                                                                                                                             | planned — derivable from symbol-level reach (importer package ≠ owner package)                                                                                                                                                                                                                         |

**4. History × structure joins** — the sharpest separation-of-concerns signals

| Metric                      | One-line definition                                             | Status                                                                 |
| --------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| unexplained co-change share | share of co-change partners with **no import path** to the file | candidate (file-level); package-level hidden coupling **shipped** (§C) |
| package hidden coupling     | co-change without a dependency edge                             | **shipped** (§C)                                                       |

**5. Rework / line-survival family** — deliberately **not** product metrics

Measured in `benchmarks/decision-value` (short-lived lines, fix follow-ups,
reverts) and used there as evaluation outcome proxies. Excluded from the
product by decision (2026-08-01): survival conflates "fixed" with "problem
nobody has noticed yet" — a survivorship blind spot (docs/11 §11). They stay
as the harness's measuring stick, never as a quality claim.

Validation obligations per family: persistence and entanglement metrics are
window observations (§B-2 stability note); structural metrics are exact
counts needing no statistical validation. Their **relevance** as standalone
forecasters was measured in the 2026-08-01 v2 run and is **negative** (§B-2):
high blast radius does not predict future wide edits (transitive reach OCap
0.006–0.079 — deep type contracts are the _stable_ part of a codebase). The
correct reading is conditional: blast radius is the exposure **if** a change
happens; cross it with churn/chronicity for likelihood, and keep the two
judgments separate.

---

## C. Temporal / Change Coupling

**採用する分母**: **Tornhill/Code Maat 方式（対称・平均）をデフォルト**にし、confidence（非対称）もオプションで出す。

```
degree(A,B) = 2·|A∩B| / (|A|+|B|) × 100   # デフォルト（対称）
confidence(A⇒B) = |A∩B| / |A|             # オプション（方向性）
SOC(A) = Σ_{B≠A} |A∩B|
```

**デフォルトフィルタ**（設定可、CodeScene 初期値に倣う）:

- 最小リビジョン: 5（< 5 のファイルは無視）
- 最小共有コミット: 5
- 最小結合度: 30%
- **巨大 changeset 除外: 50 ファイル超のコミットは共変更計算から除外**

**dowsing 独自**: coupling を **file 粒度**と **package 粒度**の両方で計算。

- **パッケージ間 coupling**: 異なるパッケージのファイルが共変更される度合い。
- **型依存との突き合わせ（賭け1）**: 「依存グラフに辺がないのに高 coupling」＝**隠れた結合**として強調。「辺があるのに高 coupling」＝自明、として区別。

**出力**: coupling graph（ノード=file/package、エッジ=結合度）、SOC ランキング、隠れた結合リスト。

---

## C-2. Churn の検証（偽 churn の除外）★差別化

変更頻度は hotspot の半分を占める入力だが、**git の行 diff は意味の変化を判定できない**。
リネーム・整形・コメント修正は行 diff 上は大きな変更に見え、churn を膨らませる
（CodeScene も「型リネームで churn が誇張される」ことを弱点として認めている）。
さらにリリース自動化が**リテラル値だけを永久に書き換え続ける生成値ファイル**
（バージョン文字列・ビルドスタンプ）は、実工数ゼロのまま churn 首位を占拠する
（storybook の `versions.ts` / `version.ts` で実測。
[docs/11](./11-validation-methodology.md) addendum「Known contaminant」）。

各リビジョンの内容を AST 比較して判定する。フィンガープリントは 3 種:

```
shape              = hash(構造。識別子名のみ除外。リテラル値・演算子は含む)
shapeWithNames     = hash(構造 + 識別子名 + リテラル値)          # 完全な AST
shapeWithoutValues = hash(構造 + 識別子名。リテラル値のみ除外)
                     ※ リテラル値 = Literal の value/raw/bigint、
                       テンプレートリテラル本文、JSX テキスト

identical    : before === after                      # ファイル移動・モード変更
format-only  : shapeWithNames 一致                   # 空白・コメント・セミコロン
value-only   : shapeWithoutValues 一致 かつ ノード数一致  # リテラル値バンプ
rename-only  : shape 一致 かつ ノード数一致            # 識別子のリネーム
changed      : 上記以外（リネーム + 値変更の複合もここ = 安全側）
unknown      : パース失敗 / ノード数 < 5

effective_commits(f) = |changed| + |unknown| + 1     # 最古リビジョンは比較相手がないため +1
effective_ratio(f)   = effective_commits / raw_commits
```

**設計上の非対称性（意図的）**: `unknown` は実変更として数える。
判定不能な変更を「偽 churn」と誤って除外する（偽陰性）ほうが、
churn をやや過大評価する（偽陽性）より危険なため、安全側に倒している。

**value-only の非対称性（これも意図的、逆向き）**: 値の変更は意味を変える
（`'9.1.0'` → `'9.2.0'` は挙動を変える）が、**構造的なリファクタリング対象を
指す指標としての churn には数えない**。手作業の定数チューニング
（`timeout: 3000` → `30000` のような真正の修正）も巻き込まれるが、
(1) 実測ではバンプ自動化の件数が定数修正を桁で圧倒し、(2) 値しか変わらない
ファイルには リファクタリングすべき構造がそもそもない。内訳（breakdown）は
常に出力されるので、判断は消費者（エージェント）が覆せる — 合成スコアに
埋めない、という本プロジェクトの原則どおり。

**判定の集約がそのまま「生成値ファイル」検出になる**: breakdown が
value-only に支配され effective_ratio が崩壊したファイルが、
永久再生成される値ファイルである。`analyze` は effective_ratio < 0.95 の
上位ファイルに警告を出す。

**コスト**: リビジョンごとに `git show` が必要なため全ファイルには適用できない。
hotspot 上位 N 件のみを対象とするオプトイン（`--verify-churn`、既定 OFF）。
バンプファイルは churn 首位に来るからこそ、上位 N 検証で捕捉できる。

**補助フィルタ（履歴収集側・全ファイル対象）**: バンプ自動化の多くは機械
アカウントで走るため、bot 除外（[09-pitfalls.md](./09-pitfalls.md) #7）が
第一の防衛線になる。`[bot]` 括弧付きに加え、名前末尾の独立トークン
`-bot`/`_bot`/`.bot`、メールローカル部末尾の `-bot@`/`+…-bot@`/`-robot@` を
除外する（storybook-bot / Angular Robot で実証）。部分文字列一致は使わない
（実在の反例: `stevenprobot@gmail.com` は人間、`universal-robots.com` は
ドメイン、"Jan Bot" は実在人名 — 名前側で空白区切りを対象外にする理由)。

**型情報は不要**。構文 AST の比較だけで成立する。

---

## D. Code Age / Complexity Trend

- **Code Age**: ファイルの最終変更からの経過（月粒度）。リネーム追跡を有効化（[09-pitfalls.md](./09-pitfalls.md)）。年齢分布チャート。
- **Complexity Trend**: hotspot の各履歴バージョンの複雑度を時系列化。安価な**字下げ複雑度**を使う（全リビジョンの再パースを避ける）。上昇=劣化、下降=改善。

---

## E. Code Health（透明版）★差別化 gap-3

CodeScene のブラックボックスに対し、**全公開・分解可能**なヘルススコアを定義する。

**方針**: 複数の code smell を検出し、各 smell に重みを付けて 0–10 のスコアに集約。**各ファイルのスコアは「どの smell が何点引いたか」を完全に分解表示**できる。

初期に実装する smell（[02-foundations.md](./02-foundations.md) §3 と CodeScene カタログから、TS で計算可能なもの）:

| smell                     | 検出                        | 根拠                   |
| ------------------------- | --------------------------- | ---------------------- |
| Complex Method            | cyclomatic > 閾値           | McCabe                 |
| High Cognitive Complexity | cognitive > 閾値(15)        | Campbell/SonarSource   |
| Deep Nesting              | nesting depth > 3           | —                      |
| Large Method              | 関数 LoC > 閾値             | —                      |
| Large File                | ファイル LoC > 閾値         | —                      |
| Many Function Arguments   | 引数数 > 閾値               | Primitive Obsession 系 |
| Low Cohesion              | LCOM 系（TS 適応）          | —                      |
| Bumpy Road                | 1関数内の複数の深いネスト塊 | Tornhill               |
| Duplicated Code           | AST ハッシュ重複            | —                      |

```
health(f) = 10 − Σ_smell (weight_smell × severity_smell(f))   # 下限 1.0 にクランプ
health(pkg) = LoC 重み付き平均(health(f))   # CodeScene と同じ集約

severity(value, threshold) = min(1, (value − threshold) / (threshold × 2))   # 閾値以下なら 0
```

- **severity を飽和させる理由**: 極端な外れ値が 1 つあるだけでスコアが振り切れるのを防ぐ。
  閾値ちょうどで 0、閾値の 3 倍で 1 に到達する線形写像。
- **重みはデフォルト公開＋設定可**。「我々の重みは仮説」であることを明示し、リポジトリでの校正手段を提供。
- **正直さ**: LoC のみのベースラインと health の差分を併記する（CodeScene が隠す点）。

### 実装済みの smell と既定の重み（Phase 5, 2026-07-31）

| smell                     | 既定閾値        | 既定重み | 根拠                                                     |
| ------------------------- | --------------- | -------- | -------------------------------------------------------- |
| High Cognitive Complexity | cognitive > 15  | **3.0**  | 理解コストの直接の代理指標。最も裏付けがあるので最も重い |
| Complex Method            | cyclomatic > 10 | **2.5**  | テストで網羅すべき経路数（McCabe）                       |
| Large File                | LoC > 400       | **1.5**  | 間接的な指標なので軽め                                   |
| Many Arguments            | args > 4        | **1.0**  | 呼び出し側との結合                                       |

重みの合計は 8.0 なので、既定では**最悪でも health 2.0** が下限になる（1.0 への到達には smell の追加が必要）。
smell を増やすほど下限は下がる設計。

### 実データによる検証（2026-07-31, 実プロジェクト A: 3,172 commits / 2,238 files / 40 packages）

#### 1. 閾値は実データの p95 とほぼ一致する ✅

| 指標               | p50 | p75 | p90 | **p95** | p99 | 既定閾値 | 発火率 |
| ------------------ | --: | --: | --: | ------: | --: | -------- | -----: |
| LoC                | 102 | 209 | 354 | **443** | 593 | > 400    |   7.0% |
| cyclomatic（最大） |   2 |   4 |   8 |  **11** |  18 | > 10     |   5.2% |
| cognitive（最大）  |   2 |   5 |  12 |  **18** |  34 | > 15     |   6.6% |
| args（最大）       |   — |   — |   — |       — |   — | > 4      |   0.6% |

仮説として置いた 3 つの閾値が、実在コードベースの **p95 付近に独立して着地した**。
smell を 1 つ以上持つファイルは 13.4%、無傷が 86.6%。「上位 5% を指す」という
設計意図どおりに機能しており、ノイズでも空振りでもない。

**Many Arguments はこのリポジトリでは 0.6% しか発火しなかった**が、これは
リポジトリ固有の性質だった（後述の OSS 8 件では 0.8〜6.4%）。単一リポジトリから
smell の要否を結論してはいけない、という教訓としてここに残す。

#### 2. health は LoC の言い換えか ✅（ただし条件付き）

全ファイルの順位相関は **Spearman ρ = 0.965** で、一見「LoC の言い換え」に見える。
しかしこれは smell を持たない 86.6% のファイルが平坦に並ぶことによるもので、
**実際に使われる上位では一致しない**。

| 最悪ランキング | LoC ベースラインとの重なり |
| -------------- | -------------------------: |
| top 20         |                     **0%** |
| top 50         |                        14% |
| top 100        |                        24% |
| top 200        |                        49% |

上位 20 件は**一件も重ならない**。典型例は LoC 368 / cognitive 74 のように
「短いのに極端に入り組んだ」ファイルで、行数だけでは絶対に見つからない。
主張は成立するが、**「全体の相関」ではなく「上位の入れ替わり」で語るべき**。

#### 3. hotspot の予測力 ❌ 検証できていない

train（3,172 commits, 〜6/25）の順位で、test 期間（〜7/10, fix 51 件 / 対象 90 ファイル）
の修正を予測できるかを測った。**同一期間で測ると churn に fix 自身が入って循環する**ため、
時間で分割している。

露出量（大きいファイルは何をしても触られる）の交絡を除くため、
test 期間に触られた 1,278 ファイルを母集団として AUC を取った。

| 順位付け           |   AUC |
| ------------------ | ----: |
| LoC のみ           | 0.634 |
| hotspot (churn×cx) | 0.616 |
| cognitive（最大）  | 0.585 |
| churn のみ         | 0.569 |
| health の悪さ      | 0.563 |
| （予測力なし）     | 0.500 |

**hotspot は LoC 単独に勝っていない。** ただしこれを「hotspot は無効」と読むのは誤り
で、正しくは**このデータでは判定できない**。理由は 3 つ:

1. 対象は全履歴が 6 週間・著者 2 名の実質グリーンフィールド。churn が保守ではなく
   初期構築を反映しており、Tornhill の前提（保守フェーズの変更頻度）が成立しない。
2. test 期間が 2 週間、fix 51 件、対象 90 ファイルと標本が小さい。
   LoC と hotspot の差（AUC 0.018）は誤差の範囲。
3. fix の判定がコミットメッセージの正規表現で、精度が低い。

**必要なのは追加の解析ではなく、別のデータ**（保守フェーズに入った 2 年以上の
リポジトリ + issue 紐付けや revert による確度の高い欠陥ラベル）。
→ 次節で公開 OSS 8 件に対して実施した。

### 公開 OSS 8 リポジトリでの検証（2026-07-31）

前節の制約（グリーンフィールド・小標本・低精度ラベル）をすべて解消するため、
成熟した TypeScript モノレポ 8 件、計 **202,604 コミット**で回した。

| リポジトリ            | 履歴  | files | test 期間の fix 対象 |
| --------------------- | ----- | ----: | -------------------: |
| vuejs/core            | 2018– |   478 |                  185 |
| jestjs/jest           | 2014– |   931 |                  111 |
| vitejs/vite           | 2020– |   560 |                  220 |
| microsoft/playwright  | 2019– |  1398 |                  657 |
| nrwl/nx               | 2017– |  4712 |                 2200 |
| angular/angular       | 2014– |  5604 |                  371 |
| nestjs/nest           | 2017– |  1676 |           21（除外） |
| storybookjs/storybook | 2016– |  3986 |           22（除外） |

**手法**: train = 分割日以前 12 か月（dowsing の既定期間）、test = 直後 12 か月。
同一期間で測ると churn に fix 自身が入って循環するため、時間で分割している。
欠陥ラベルは conventional commit の `fix` 接頭辞 **かつ** issue 参照を要求した
（前節の正規表現より精度が高い）。nest と storybook は厳格ラベルで fix 対象が
30 件を切ったため評価から除外した（両者とも squash merge で規約が守られていない）。

#### 全体の順位（AUC）では LoC が勝つ

露出量の交絡を除くため「test 期間に触られたファイル」を母集団とした。

| リポジトリ           | hotspot | churn |   LoC |
| -------------------- | ------: | ----: | ----: |
| vuejs/core           |   0.641 | 0.589 | 0.685 |
| jestjs/jest          |   0.605 | 0.594 | 0.625 |
| vitejs/vite          |   0.679 | 0.648 | 0.719 |
| microsoft/playwright |   0.637 | 0.636 | 0.722 |
| nrwl/nx              |   0.641 | 0.629 | 0.684 |
| angular/angular      |   0.700 | 0.674 | 0.724 |

**8 件中 7 件で LoC 単独が hotspot を上回った。** これは既知の現象で、
欠陥予測研究ではファイルサイズが「打ち破れない基準線」として繰り返し報告されている。
train 期間を 20 年に広げても、ラベルを緩めても、結果は変わらなかった。

#### 上位（precision@20）では逆転する

しかし **AUC は全体の順位を測る指標で、dowsing の使われ方ではない**。実際の利用は
「上位 10〜20 件を見る」であり、そこを測ると絵が変わる。基準率がリポジトリごとに
0.4〜41% と大きく違うので、リフト（基準率の何倍当てたか）で揃える。

| リポジトリ           | 基準率 |  hotspot | churn |      LoC |
| -------------------- | -----: | -------: | ----: | -------: |
| vuejs/core           |  38.7% |     2.3x |  1.9x |     2.2x |
| jestjs/jest          |  11.9% |     4.2x |  4.6x |     4.2x |
| vitejs/vite          |  37.1% |     2.6x |  2.4x |     2.7x |
| microsoft/playwright |  37.8% |     2.6x |  2.6x |     2.4x |
| nrwl/nx              |  41.2% |     2.3x |  2.4x | **1.2x** |
| angular/angular      |   5.7% |    10.4x | 10.4x |     5.2x |
| **平均**             |        | **4.1x** |  4.1x |     3.0x |

**上位 20 件では hotspot が LoC を明確に上回る（4.1x vs 3.0x）。**
差が最も出たのは nx（2.3x vs 1.2x — LoC はほぼランダム）と
angular（10.4x vs 5.2x）。LoC は「大きいが安定したファイル」を上位に積み上げるが、
hotspot はそれを変更頻度で外す。

これは前節の health と LoC ベースラインの関係と同じ構図で、
**相関は全体で、価値は上位にある**。評価は AUC ではなく precision@K で行うべき。

#### 複雑度を掛ける効果は「慢性ファイル」でだけ現れる

正例を「fix が 1 回以上」にすると **churn 単独が hotspot と同点（4.1x）**で、
複雑度による上積みは観測できない。しかしこれは正例の定義の問題だった。

| 正例の定義                  |   hotspot | churn |  LoC |
| --------------------------- | --------: | ----: | ---: |
| test 期間に fix が 1 回以上 |      4.1x |  4.1x | 3.0x |
| **fix が 3 回以上**（慢性） | **14.4x** | 12.2x | 7.7x |
| **fix が 5 回以上**         | **16.3x** | 15.5x | 8.4x |

リポジトリ別に見ても、慢性ファイル（3 回以上）では **5 件中 4 件で hotspot が
churn を上回る**（vue +2.0 / vite +1.4 / playwright +0.4 / angular +8.5、
負けは nx の −1.0 のみ）。

複雑度は「**欠陥が起きるか**」ではなく「**一度で直しきれるか**」に効いている。
単純なファイルは 1 回の修正で終わり、複雑なファイルは同じ場所を何度も直すことになる、
という仮説と整合する。これは hotspot = churn × complexity という式が
「修正が繰り返される場所」を指すためのものだ、という解釈を支持する。

#### 閾値は妥当だがリポジトリ依存

| リポジトリ            | LoC p95 | cyc p95 | cog p95 | large |   cog |   cyc | args | 無傷 |
| --------------------- | ------: | ------: | ------: | ----: | ----: | ----: | ---: | ---: |
| vuejs/core            |    1034 |      20 |      52 | 19.2% | 22.2% | 14.9% | 8.2% |  63% |
| jestjs/jest           |     466 |      11 |      20 |  6.6% |  7.6% |  5.6% | 5.9% |  84% |
| vitejs/vite           |     567 |      14 |      38 |  7.5% | 12.3% |  7.5% | 4.5% |  85% |
| microsoft/playwright  |     696 |      16 |      30 | 11.4% | 13.3% |  9.8% | 6.4% |  76% |
| nestjs/nest           |     259 |       4 |       6 |  2.6% |  0.7% |  0.3% | 2.2% |  95% |
| nrwl/nx               |     582 |      12 |      25 |  8.5% | 10.5% |  6.5% | 5.1% |  81% |
| angular/angular       |     526 |      10 |      19 |  6.7% |  6.8% |  4.3% | 6.0% |  85% |
| storybookjs/storybook |     372 |       9 |      16 |  4.5% |  5.5% |  3.7% | 0.8% |  90% |

既定閾値（LoC>400 / cyclomatic>10 / cognitive>15）は 8 件中 6 件で発火率
4〜13% に収まり、意図した「上位 5〜10% を指す」水準で機能した。一方で
**vue/core では 15〜22%、nest では 0.3〜2.6%** と外れる。既定値は出発点であって
最終値ではないという設計方針（設定可・校正対象）が、実データで裏付けられた形になる。

#### 校正モード（`--calibrate`）

上のばらつきに対応するため、閾値をリポジトリ自身の分布から決めるモードを入れた
（既定 p95、オプトイン）。smell 保有率のばらつきが **7.4 倍から 1.75 倍に収束**する。

| リポジトリ            | 既定での smell 保有率 | 校正後 | 校正された閾値                |
| --------------------- | --------------------: | -----: | ----------------------------- |
| vuejs/core            |                   37% |  11.9% | cyc>20 cog>45 loc>1043 args>6 |
| jestjs/jest           |                   16% |   9.0% | cyc>11 cog>33 loc>467 args>6  |
| vitejs/vite           |                   15% |   6.8% | cyc>18 cog>45 loc>583 args>6  |
| microsoft/playwright  |                   24% |  11.7% | cyc>16 cog>38 loc>696 args>5  |
| nestjs/nest           |                    5% |   6.9% | cyc>8 cog>14 loc>260 args>4   |
| nrwl/nx               |                   19% |  10.3% | cyc>13 cog>34 loc>590 args>5  |
| angular/angular       |                   15% |   8.9% | cyc>11 cog>31 loc>526 args>6  |
| storybookjs/storybook |                   10% |   8.2% | cyc>10 cog>27 loc>373 args>4  |

**校正は絶対評価を相対評価に変える。** 常に上位 5% 前後が出るので、
コードベース全体が均一に劣化している状態は見えなくなる。だから既定にはしない。

閾値には上下限を置いた（cyclomatic 8–30 / cognitive 12–45 / LoC 250–1200 / args 4–8）。
下限が要るのは単純なリポジトリで p95 が現実離れして低くなるため（nest の cyclomatic
p95 は 4）、上限が要るのは複雑なリポジトリで青天井になり「全員が悪いなら誰も悪くない」
になるため（vue/core の cognitive p95 は 52）。

出力の `config.healthThresholds` には**校正後の値**が入る。スコアの再現に必要なのは
実際に使った閾値であって既定値ではない。**形は変わらないので `schemaVersion` は据え置き**。

**前節の「Many Arguments は死んでいる」は誤りだった**。OSS では 0.8〜6.4% 発火し、
jest 5.9% / angular 6.0% / playwright 6.4% と他の smell と遜色ない。
単一リポジトリから smell の要否を結論してはいけない。

---

## F. Knowledge / Ownership / Bus Factor

- **Ownership**: `ownership(d,f) = commits_by_d(f) / total_commits(f)`。main developer は**追加行数ベース（deep history）**を採用（blame の shallow ownership を避ける）。
- **Minor contributors**: ownership < 5% の貢献者数（**欠陥との相関が最強**の指標）。
- **Bus Factor（パッケージ単位）★ gap-5**: Avelino の DOA + greedy（[02-foundations.md](./02-foundations.md) §4.3）を**パッケージ粒度**で計算。「このパッケージは bus factor 1」を出す。既存ツールにない。
- **Knowledge Map**: ファイル/パッケージを main developer で着色。
- **Off-boarding シミュレーション**: 開発者を除外したときに孤立するパッケージ（hotspot 重み付き）。
- **前提**: `.mailmap` 正規化と bot 除外を**必ず先に**行う。

---

## G. Risk（PR/コミット単位、後期フェーズ）

- コミットを技術指標（変更量・ファイル数・diffusion=触れたパッケージ数）＋社会指標（作者の経験）で 1–10 採点。
- **dowsing 独自の diffusion**: 「何**パッケージ**に跨るか」をパッケージグラフで測る。
- delta 分析（PR で health 低下・hotspot 悪化を検出）は CI 統合フェーズ。

---

## メトリクス × 粒度 マトリクス（実装対象の一覧）

| メトリクス                   | function  | file  | package       | workspace | フェーズ         |
| ---------------------------- | --------- | ----- | ------------- | --------- | ---------------- |
| LoC / Cyclomatic / Cognitive | ✅        | ✅    | ✅(集約)      | ✅        | MVP              |
| Hotspot                      | ✅(X-Ray) | ✅    | ✅ ★          | ✅        | MVP              |
| Change Coupling              | ✅        | ✅    | ✅ ★          | —         | v1               |
| 隠れた結合（型×共変更）      | —         | ✅ ★★ | ✅ ★★         | —         | v1+              |
| Code Age / Trend             | —         | ✅    | ✅            | ✅        | v1               |
| Code Health（透明版）        | ✅        | ✅    | ✅            | ✅        | v1（smell 漸増） |
| Ownership / Minor            | —         | ✅    | ✅            | ✅        | v1               |
| Bus Factor                   | —         | —     | ✅ ★          | ✅        | v1               |
| Off-boarding sim             | —         | —     | ✅ ★          | ✅        | v2               |
| Commit/PR Risk               | —         | —     | ✅(diffusion) | —         | v2               |

★ = CodeScene にない、または弱い差別化ポイント。★★ = 型情報を使う最有力の差別化。

## デフォルト閾値の一覧（すべて設定可・校正対象）

| 閾値                      | 既定     | 出典             |
| ------------------------- | -------- | ---------------- |
| cyclomatic 警告           | 10       | CodeScene/ESLint |
| cognitive 警告            | 15       | SonarSource      |
| nesting depth 警告        | 3        | CodeScene        |
| coupling 最小リビジョン   | 5        | Code Maat        |
| coupling 最小結合度       | 30%      | Code Maat        |
| 巨大 changeset 除外       | 50 files | CodeScene        |
| minor contributor         | < 5%     | Bird et al.      |
| bus factor カバレッジ停止 | < 50%    | Avelino          |
| hotspot 期間              | 12 か月  | —                |
