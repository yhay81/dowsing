# 01. CodeScene が解いている問題（問題空間のカタログ）

> 出典: codescene.com 公式ドキュメント、Adam Tornhill 著 _Your Code as a Crime Scene_ / _Software Design X-Rays_、論文 "Code Red: The Business Impact of Code Quality"（Tornhill & Borg, TechDebt 2022, arXiv:2203.04374）。調査日 2026-06。

ここは「我々が作り直す対象＝問題空間」のカタログ。各機能が**何を・なぜ・どう**やっているかを押さえる。計算式の学術的詳細は [02-foundations.md](./02-foundations.md)。

## 0. 中核思想：Behavioral Code Analysis

> _"static analysis works on a snapshot of the codebase while CodeScene considers the temporal dimension and evolution of the whole system."_

従来の静的解析は「ある時点」だけを見る。CodeScene は **git 履歴（時間軸）** を加える。動機は3つ：

1. **すべてのコードは等価でない**: 複雑度だけで評価すると、めったに触らないコードまで等しく警告対象になり優先順位がつかない。
2. **べき乗則的な集中**: 開発活動の大半はコードベースの小さな部分に集中する（ロングテール）。だから「頻繁に触る × 問題がある」小部分への投資が高 ROI。
3. **組織の可視化**: ソースに現れない「知識の偏在」「退職リスク」を git 履歴から復元できる。

実証（Code Red 論文, 39 codebase / 30,737 files）：低 Code Health のファイルは欠陥が **15倍**、開発時間が **124% 増**、不確実性（最大サイクルタイム）が **9倍**。

## 機能カタログ（定義 / 計算 / 目的）

### 1. Hotspots — 中核

- **定義**: 「頻繁に作業しなければならない複雑なコード」。
- **計算**: 2指標の**重なり**。複雑度の代理＝**ファイルの行数(LOC)**、労力の代理＝**コミット頻度**。可視化では円の面積=LOC、色の濃さ=変更頻度。**閉じた合成式は非公開**。書籍版の関数レベル定式化は `Hotspot = Change Frequency × Complexity`。
- **時間窓**: sliding window（過去に hot だったが安定した箇所が最近のトレンドを歪めないように）。推奨6か月〜2年。
- **目的**: 改善リソースを「頻繁 × 複雑」に集中し ROI 最大化。

### 2. Code Health — 模倣困難な独自指標

- **定義**: ソースから抽出した **25〜30 個の "code biomarker"** を集約した独自スコア。**10.0（健全）〜1.0（不健全）**。
- **カテゴリ**: Healthy ≥ 8.0 / Warning 4.0–7.9 / Alert < 4.0。
- **集約**: ファイル間は **LoC を重みとする加重平均**（大きく不健全なファイルを正しく重く見る）。
- **アラート**: 過去1年で **0.1 以上低下**で "Declining Code Health"、1か月で 0.1 改善で称揚。
- **構成**: ISO 5055 保守性要素 ＋ 設計レベルの code smell。**式・重み・閾値は非公開**（社内 hand-score で決定）。
- **目的**: 単なる複雑度でなく「保守コスト・欠陥リスクと相関する品質」を数値化し、hotspot と掛け合わせる。

### 3. Code Smell カタログ（Code Health の構成要素）

Module / Function / Implementation の3階層。主なもの：

- **Module**: Low Cohesion（LCOM4）, Brain Class/God Class, Developer Congestion, Complex code by former contributors, Lines of Code。
- **Function**: Brain Method/God Function（LOC × cyclomatic × nesting × centrality の compound）, DRY Violations（**一緒に変更される**重複）, Complex Method（cyclomatic）, Primitive Obsession, Large Method。
- **Implementation**: Nested Complexity（nesting depth）, **Bumpy Road**（責務をカプセル化できず複数の論理チャンクを持つ。depth × quantity × size で採点）, Complex Conditional（1条件内の AND/OR 複数）。
- 設定可能な閾値例: cyclomatic 警告 = 10、nesting depth 警告 = 3、constructor 引数上限など。`code-health-rules.json` で配布。

### 4. Temporal / Change Coupling（変更の時間的結合）

- **定義**: 直接の依存がなくても「時間とともに一緒に変更される」ファイル群＝**隠れた依存**。
- **計算**: 結合度 = 一緒に変更される割合（%）。By Commits（同一コミット）と By Logical Changesets。
- **デフォルトフィルタ例**: リビジョン < 10 を無視、共有コミット < 10 を無視、結合 < 50% を除外、**50ファイル超の changeset を無視**（大規模再編によるバイアス回避）。
- **Sum of Coupling (SOC)**: あるファイルが他の任意のファイルと一緒に変わる回数の総和＝アーキテクチャ上の中心。
- **目的**: コピペ検出、アーキテクチャ腐敗、隠れた依存の発見。

### 5. Complexity Trends（複雑度トレンド）

- **計算**: hotspot の**各履歴バージョンを取得**して複雑度を時系列プロット。複雑度＝**indentation ベース**（タブ→スペース換算、コメント/空行除去、字下げ数を数える）。max/median/std dev を表示。
- **目的**: 「劣化中か／リファクタで改善したか」を可視化。早期警告。
- **限界**: フォーマッタ変更で断絶。字下げに現れない複雑性（stream/list comprehension 等）を過小評価。CodeScene 自身が "heuristic, not absolute truth" と明言。

### 6. Code Age（コード年齢）

- **定義**: ファイルへの最終変更からの経過（月粒度）。
- **重要性**: 古く触られないコード＝安定化（commodity 化、ライブラリ抽出候補）。最も危険なのは middle-aged code（元の開発者が忘れたが安定もしていない）。
- **限界**: ディレクトリ移動で age がリセットされ若く見える。

### 7. Knowledge Maps / Bus Factor / Off-boarding（社会的分析）

すべて git コミット履歴ベース。

- **Knowledge Map**: 開発者を所有コードへマッピング（色 = main developer = 最も多くコードを貢献した人）。**deep history の貢献コード量**で決定（shallow ownership = blame は整形/リネームに脆弱なので使わない）。
- **Knowledge Islands / Bus Factor**: 単一開発者しか知らないコードの割合。バス係数。
- **Off-boarding シミュレーション**: 退職候補を選ぶと、その人の頭にしかないコードが赤くハイライト。**hotspot で重み付け**（些末なファイルの孤立は低リスク）。
- **Fragmentation / fractal value**: 0（単一作者）〜1.0（多数の小貢献）。Herfindahl 系の集中度。多数の開発者が触るコードは欠陥が多い（Conway's law）。
- **Team-Code Alignment**: Team Coupling と Team Cohesion で Conway の法則の適合度を評価（< 5% の依存はフィルタ）。

### 8. X-Ray（関数レベルの深掘り）

- **定義**: 大きな hotspot ファイルの内部で、関数/メソッド単位の hotspot 分析。
- **計算内容**: 関数レベル hotspot ＋ cyclomatic、関数レベルの change coupling（dependency wheel で可視化）、関数ごとの complexity trend、コード重複/類似度（コピペ × 共変更＝「意味のある clone」）。
- **言語依存**: 言語ごとのパーサが必要。TS/TSX/JS/JSX は Full Support（Code Health + X-Ray 対応）。

### 9. Defect Prediction / Risk（欠陥・リスク予測）

- **定義**: 欠陥数そのものでなく「risky commit」を予測。コードベース固有の risk profile に対する相対値。
- **スケール**: コミットを **1〜10** で採点、**7以上を high risk**（デフォルト）。
- **計算**: 技術指標（変更量・ファイル数・diffusion）＋ 社会指標（開発者の experience）。
- **Early Warnings**: Emerging Hotspots / Complexity surges / High-risk commits。

### 10. Delivery / PR / Branch 分析

- **Delta Analysis**: PR/MR で webhook 発火、Code Health 低下や hotspot 目標違反を **Quality Gate** として PR に返す（GitHub Check Run）。
- **Branch Analysis**: lead time 測定、Delivery Risk score。
- **Delivery dashboards**: Jira 等 × git で Planned vs Unplanned work、cycle time、rework を可視化。

### 11. Technical Debt Prioritization & ROI

- **核**: `Code Health（品質） × Hotspot（活動）` を交差させ、「問題が多い AND 頻繁に触る」コードだけを修正対象に。
- **Refactoring Targets**: 赤いターゲット（最上位の技術的負債）を直すのが最高 ROI。多数モジュールと共変更・多開発者影響で優先度を引き上げ。

## 可視化の種類

| 可視化                             | 内容                                             | size                    | color                          |
| ---------------------------------- | ------------------------------------------------ | ----------------------- | ------------------------------ |
| Enclosure diagram / circle packing | フォルダ→ファイル階層の入れ子の円（hotspot map） | LOC                     | Code Health 重大度 or 変更頻度 |
| Knowledge Map                      | 同じレイアウトを authorship で再着色             | サイズ                  | 開発者/チーム（黒 = 退職者）   |
| Fractal Figure                     | 1ファイルの貢献者の拡散                          | 断片面積=貢献割合       | 開発者                         |
| Change Coupling graph              | 共変更ネットワーク                               | ノード=モジュール       | エッジ=結合トレンド            |
| X-Ray dependency wheel             | hotspot 内のメソッド間結合                       | —                       | —                              |
| Complexity/Health Trend chart      | 時系列                                           | X=時間, Y=複雑度/health | トレンド                       |

## 我々への示唆

- **再現容易な部分**（hotspot, coupling, age, knowledge map）と**模倣困難な部分**（Code Health の式、ACE）を区別する。前者は差別化にならない → 型情報・パッケージグラフ・DX で上回る必要がある。詳細は [03-landscape.md](./03-landscape.md)。
- **可視化の定番**（circle packing, coupling graph, knowledge map, trend chart）は踏襲しつつ、**パッケージグラフ**という新しい主役を加える。

## Sources（主要）

- https://docs.enterprise.codescene.io/latest/guides/technical/hotspots.html
- https://docs.enterprise.codescene.io/latest/guides/technical/code-health.html
- https://docs.enterprise.codescene.io/latest/guides/technical/temporal-coupling.html
- https://docs.enterprise.codescene.io/latest/guides/social/knowledge-distribution.html
- https://docs.enterprise.codescene.io/latest/guides/technical/xray.html
- https://arxiv.org/abs/2203.04374 (Code Red)
- _Your Code as a Crime Scene_ / _Software Design X-Rays_ (Adam Tornhill)
