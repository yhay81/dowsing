# 02. 学術的基盤と計算式

> behavioral code analysis / mining software repositories (MSR) のメトリクスを**正しく**実装するための、一次資料に基づく定義集。各項目は「根拠 / 計算式 / 実装注意」で整理。調査日 2026-06。

## 全体の最重要注意

1. どの複雑度プロキシ（LoC / 字下げ / Cyclomatic / Cognitive）も**互いに強く相関**する。hotspot の第一近似としては大差ないが、いずれも「認知的複雑度」の完全な代理ではない。
2. **「結合度」の計算式は流派で分母が異なる**（§2）。実装前にどの定義を採るか固定すること。**最大の互換性リスク**。
3. 多くのメトリクスは欠陥との**相関**であって**因果**ではない。優先順位付けのヒューリスティックとして使う。
4. **履歴データ自体の汚染**（リネーム未追跡・整形コミット・squash 等）が、定義の正しさより結果を左右する（[09-pitfalls.md](./09-pitfalls.md)）。

---

## 1. Hotspot（変更頻度 × 複雑度）

**根拠**: Tornhill「hotspot = 頻繁に対処する複雑なコード」。先行研究 Graves et al. (2000, TSE)「過去の変更回数は LoC より優れた欠陥予測子」、Nagappan & Ball (2005, ICSE)「相対 churn が欠陥密度を高精度予測」。

**計算式**（固定の積ではなく2次元の交差というのが原典の立場）：

```
change_frequency(f) = 対象期間のコミット回数
complexity(f)       = LoC（または字下げ複雑度 / Cyclomatic / Cognitive）
hotspot(f) = 両者が共に高いファイル
```

実用上は `score = change_frequency × complexity` を実装してランキングに使うことが多い（我々もこれを採用予定、[04-metrics.md](./04-metrics.md)）。

**LoC は複雑度の妥当なプロキシか**: Jay et al. (2009) — 120万ファイルで `CC ≈ a·LoC + b`、R² ≈ 0.90。ファイル単位なら LoC ≈ 複雑度は実用上正当。ただし**関数単位に正規化すると相関は弱まる**。重要箇所は関数レベルへ降りるべき。

**字下げ複雑度**: Hindle, Godfrey, Holt (ICPC 2008)。コメント/空行除去・タブ→スペース換算した字下げ深さの SUM / STD が複雑度プロキシ（MCC との Spearman 0.4–0.5、「中程度」）。CodeScene は MAX/MEDIAN/STD を表示。

---

## 2. Temporal / Change Coupling ★分母の流派に注意

**根拠**: Gall et al. (1998, ICSM, 論理結合の概念)、Zimmermann et al. (2005, TSE, ROSE = association rule)、D'Ambros et al. (2009, WCRE, 欠陥との関係)。

記法: `|A|` = A が変更されたコミット数、`|A∩B|` = A と B が同一コミットで共に変更された回数。

**(a) Support（共有変更回数、対称）**

```
support(A,B) = |A ∩ B|
support_norm(A,B) = |A ∩ B| / |D|     # |D| = 総コミット数
```

**(b) Confidence（方向性あり、非対称）= 学術主流**

```
confidence(A ⇒ B) = |A ∩ B| / |A|     # A が変わったとき B も変わる割合
```

**(c) Tornhill / Code Maat / CodeScene の degree of coupling（対称）**

```
degree(A,B) = |A ∩ B| / average(|A|, |B|) × 100
            = 2·|A ∩ B| / (|A| + |B|) × 100  (%)
```

**分母の流派対照（実装前に固定すること）**:

| 流派                             | 分母               | 式                              | 対称 |
| -------------------------------- | ------------------ | ------------------------------- | ---- |
| Tornhill / Code Maat / CodeScene | 平均               | `2\|A∩B\|/(\|A\|+\|B\|)`        | ○    |
| Zimmermann / 学術（confidence）  | `\|A\|`            | `\|A∩B\|/\|A\|`                 | ×    |
| Jaccard                          | 和集合             | `\|A∩B\|/(\|A\|+\|B\|−\|A∩B\|)` | ○    |
| min                              | `min(\|A\|,\|B\|)` | `\|A∩B\|/min(\|A\|,\|B\|)`      | ○    |

**Sum of Coupling**: `SOC(A) = Σ_{B≠A} |A∩B|`（割合でなく生の共変更回数の総和）。

**推奨閾値**:

| 出典            | 最小リビジョン | 最小共有 | 最小結合度     | 巨大コミット除外 |
| --------------- | -------------- | -------- | -------------- | ---------------- |
| Code Maat 既定  | 5              | 5        | 30%            | 30 ファイル超    |
| CodeScene 初期  | 10             | 10       | 50%            | 50 ファイル超    |
| Zimmermann/ROSE | support>1      | —        | confidence>0.5 | 30 entities 超   |

---

## 3. Code Health / 保守性メトリクス

### 3.1 Maintainability Index (MI) — 使うなら補助に留める

回帰多項式で**導出が不透明**との強い批判（van Deursen 2014）。基盤指標が全て size と相関し、平均化が高リスク部分を隠す。

Visual Studio 版（Microsoft Learn で逐語確認、0–100 正規化、コメント項なし）：

```
MI = MAX(0, (171 − 5.2·ln(HalsteadVolume) − 0.23·CyclomaticComplexity − 16.2·ln(LoC)) × 100 / 171)
バンド: 0–9 赤 / 10–19 黄 / 20–100 緑
```

注意: 係数（コメント項 2.4 vs 2.46、ln vs log2）は資料間で割れる。採用変種を明示すること。**単独の品質ゲートにせず補助指標**に。

### 3.2 Cognitive Complexity（Campbell / SonarSource）★採用候補

**根拠**: Cyclomatic はテスト容易性のための指標で理解容易性に不適。Cognitive は「プログラマの直感を数値化」する設計。

**3ルール**: ①短縮構文（multiple statements を1つに読みやすくまとめる構造）は無視、②線形フローの中断ごとに +1、③中断構造のネストごとに加点。

**4種のインクリメント**:

| 種別        | nesting 加点 | nesting count 増 | 例                                            |
| ----------- | ------------ | ---------------- | --------------------------------------------- |
| Structural  | Yes          | Yes              | `if`, `for`, `while`, `catch`, `switch`, 三項 |
| Hybrid      | No           | Yes              | `else if`, `else`                             |
| Fundamental | No           | No               | 論理演算子連鎖, recursion, ラベル付き break   |
| Nesting     | (深さ分加点) | —                | 入れ子1レベルごと                             |

個別規定: switch と全 case で +1（case 数無関係）、catch は型数無関係で +1、`try`/`finally` 無視、論理演算子は同種連鎖単位で +1、`?.`/`??`/メソッド呼び出しは +0。

**実証検証**: Muñoz Barón et al. (ESEM 2020, 10 studies / 427 snippets / 約24,000 評価)。**理解時間との相関 0.54（large）**。「最初の、検証された、コードのみに基づく理解容易性指標」。ただし correctness（−0.13）や physiological（0.00）との相関は弱い → **「理解時間の代理」と位置づけるのが妥当**。

**実装注意**: B2（nesting count を増やす集合）と B3（nesting 加点を受ける集合）を**別管理**。`else if`/`else`・lambda は B2 のみ。混同するとネスト値がずれる。`eslint-plugin-sonarjs` の実装を再利用するのが安全。

---

## 4. Knowledge / Ownership / Bus Factor

### 4.1 オーナーシップと欠陥 — Bird et al. (FSE 2011)

```
ownership(d,f) = commits_by_d(f) / total_commits(f)
minor: ownership < 0.05 ;  major: ownership ≥ 0.05      # 閾値 5%（2–10% で頑健）
```

**最重要の発見**: **minor contributor（< 5% の低専門性貢献者）の数が pre-/post-release 欠陥の両方と最も強く相関**（size/churn/complexity を統制しても）。ownership（top owner 割合）が高いほど欠陥は少ない。

### 4.2 Main developer の決定法（3流派、結果が大きく異なる）

1. **commit 回数ベース**（Bird et al.）
2. **追加行数ベース**（CodeScene、deep history を使う。blame は shallow で否定）
3. **現在生存行 = git blame ベース**（素朴。整形/リネームに脆弱）

→ どれを採るか必ず明示。blame ベースはリネーム追跡を併用。

### 4.3 Bus Factor / Truck Factor — Avelino et al. (ICPC 2016)

Degree-of-Authorship (DOA) ベースの貪欲法。係数は Fritz et al. (ICSE 2010) 由来（二重検証済み）：

```
DOA(d,f) = 3.293 + 1.098·FA + 0.164·DL − 0.321·ln(1 + AC)
  FA = first authorship（d が f を作成=1, else 0）
  DL = d 自身の f への変更回数
  AC = d 以外の任意の開発者による f への変更回数
DOA_N(d,f) = DOA(d,f) / max_d' DOA(d',f)  ∈ [0,1]
author(d,f) ⇔ DOA_N > 0.75 AND DOA ≥ 3.293

# Truck Factor（greedy）
TF = 0
while A 非空:
    coverage = (1人以上の著者を持つファイル数) / 総ファイル数
    if coverage < 0.5: break
    top = ファイル数最大の著者; A から除去; TF += 1
```

注意: `AC` 項は対数減衰 `−0.321·ln(1+AC)`。アイデンティティ統合（§6）を**先に**行う（さもないと TF を過大評価）。

---

## 5. Defect Prediction（変更履歴ベース）

### 5.1 相対 churn — Nagappan & Ball (ICSE 2005)

「絶対 churn は弱い予測子、**相対** churn は高精度」。fault-prone 判別 89%。M1–M8 の相対指標（例 `M1 = Churned LOC / Total LOC`）。**比（相対化）が本質**。強相関するので PCA + 多重回帰で多重共線性を回避。

### 5.2 過去変更回数 — Graves et al. (TSE 2000)

「モジュールの期待欠陥数は変更回数に比例」。weighted time damp model（α=0.75 で約50%/年の減衰）。**開発者数は予測に寄与しない**。

### 5.3 プロセス指標 > プロダクト指標 — Rahman & Devanbu (ICSE 2013)

process metrics（commit数, churn, ownership, エントロピー等）が code metrics より予測精度・安定性で上回る。code metrics は stasis ≈ 0.96（リリース間でほぼ不変）で「同じ大ファイルを繰り返し欠陥予測」する罠。

### 5.4 SZZ（欠陥ラベル導出） — Śliwerski et al. (MSR 2005)

バグ修正コミットを正規表現＋issue 照合で特定 → 修正 diff の行を blame で遡り欠陥導入コミットを特定。**最重要ヒューリスティック: バグ報告日より後の変更は除外**。

> 注: 初期の dowsing は欠陥ラベル（SZZ）に依存しない指標を優先する。SZZ は issue tracker 連携が前提で精度が出にくく、後期フェーズ向け。

---

## 6. 実装上の落とし穴（要点、詳細は [09-pitfalls.md](./09-pitfalls.md)）

- **Tangled commits**: 1コミットに複数関心事。もつれ率 6–20%。「最も欠陥が多い」とされたファイルの 6–50% が実は違う。
- **整形/生成コミット**: 全変更の 30% 超が構造変更を伴わない（ライセンス・空白）。churn 膨張・偽結合を生む。`.git-blame-ignore-revs`、`linguist-generated` で除外。
- **リネーム/移動**: git はリネームを記録しない（diff 時に類似度50%で事後検出）。`--follow` は単一ファイルのみ・不安定。メソッド単位で 10–21% の変更が追跡漏れ、最重要 hotspot ほど影響大。`-M`/`-C` を明示、RefactoringMiner で精密化。
- **モノレポ/パッケージ境界**: リポジトリ全体で結合計算すると、プロセス起因の同時変更を誤検出。**パッケージ境界にスコープ**し 50ファイル超コミットを無視。
- **Squash-Merge**: PR を1コミットに圧潰し、co-change 粒度が消え・人工的な強結合・blame 歪み。PR API から粒度復元。
- **Identity aliasing**: 同一開発者の複数 name/email。`.mailmap` で正規化。ownership/bus-factor 計算**前**に行う。
- **Bot コミット**: dependabot/renovate（`[bot]` サフィックス）。churn/ownership 計算前に除外。

## Sources（主要）

- Hindle et al. (ICPC 2008) https://softwareprocess.es/pubs/hindle2008ICPC-reading-beside-the-lines.pdf
- Zimmermann et al. (TSE 2005) https://thomas-zimmermann.com/publications/files/zimmermann-tse-2005.pdf
- Campbell, _Cognitive Complexity_ white paper https://www.sonarsource.com/docs/CognitiveComplexity.pdf
- Muñoz Barón et al. (ESEM 2020) https://arxiv.org/abs/2007.12520
- Bird et al. (FSE 2011) https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/bird2011dtm.pdf
- Avelino et al. (ICPC 2016) https://arxiv.org/pdf/1604.06766
- Nagappan & Ball (ICSE 2005) / Graves et al. (TSE 2000) / Rahman & Devanbu (ICSE 2013) / Śliwerski et al. (MSR 2005)
- Code Maat source: https://github.com/adamtornhill/code-maat/blob/master/src/code_maat/analysis/logical_coupling.clj
