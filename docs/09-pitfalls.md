# 09. 実装上の落とし穴（履歴データの汚染と対策）

> **実装前に必読**。メトリクスの式が正しくても、入力 git データが汚れていれば結果は信用できない。CodeScene の弱点の多くもここに由来する。出典は [02-foundations.md](./02-foundations.md) §6 の研究群。

## なぜ重要か

研究によれば、**履歴データの汚染は定義の正しさより結果を左右する**。例: tangled commit のせいで「最も欠陥が多い」とされたファイルの 6–50% が実は違う。dowsing は**これらの対策を最初から組み込む**ことで、CodeScene に対する「正直さ」の差別化を実現する。

## 落とし穴と対策

### 1. Tangled commits（もつれたコミット）

- **問題**: 1コミットに複数の関心事（bugfix + refactor + feature）。もつれ率 6–20%。
- **影響**: churn 誇張、偽の coupling（同一コミットの全ペアが結合に見える）。
- **対策**: 巨大コミット（**50ファイル超**）を coupling 計算から除外。将来は untangling ヒューリスティック。最低限、除外したコミット数を**表示**する。

### 2. 整形・生成・vendored コミット

- **問題**: 機械的大規模コミット（prettier 一括・ライセンス更新・生成コード）。全変更の **30% 超**が構造変更を伴わないという研究も。churn 膨張・偽結合・blame 汚染。
- **対策**:
  - **`.git-blame-ignore-revs`** を読み、該当コミットを除外（GitHub も尊重する標準）。
  - **空白のみ差分の検出**: `git diff -w --ignore-blank-lines` が空 → フォーマットのみと判定し除外。
  - **`.gitattributes` の `linguist-generated`/`linguist-vendored`** を尊重。`*.min.*`/lockfile/`dist/`/`node_modules/` を既定除外。
  - 設定の `ignoreCommits.messages`（例 `^chore: format`）でメッセージ除外。

### 3. リネーム/移動の追跡 ★モノレポで特に重要

- **問題**: **git はリネームを記録しない**（diff 時に類似度50%で事後検出）。`git log --follow` は単一ファイルのみ・不安定。メソッド単位で変更の 10–21% が追跡漏れ、**最重要 hotspot ほど影響大**。モノレポはパッケージ間のファイル移動が多い。
- **影響**: code age がリセットされ若く見える、churn/ownership/hotspot が分断。
- **対策**: `git log` に **`-M`/`-C`（リネーム/コピー検出）を明示有効化**。`--follow` を多ファイル分析の基盤にしない。将来は RefactoringMiner 相当の AST ベース追跡（precision 0.99）。純リネームは別コミットに分けるよう README で推奨。

### 4. モノレポ / パッケージ境界

- **問題**: リポジトリ全体・コミット単位で結合を計算すると、構造依存でない「プロセス起因の同時変更」を誤検出。本来独立なパッケージが繰り返し共変更したように見え結合度が水増し。
- **対策**: メトリクスを**パッケージ/モジュール境界にスコープ**。within/across パッケージの coupling を区別。50ファイル超コミット除外。**これは dowsing の中核設計（[05-architecture.md](./05-architecture.md)）であり、CodeScene の弱点を構造的に回避する**。

### 5. Squash-Merge / Rebase

- **問題**: Squash は PR 全コミットを1つに圧潰。co-change 粒度が消え、逆に PR 全体が人工的な強結合に。blame が squash コミットを指し帰属が歪む。GitHub の squash ワークフローは TS エコシステムで一般的。
- **対策**: マージコミットは既定で除外（`--no-merges`）。**Co-authored-by トレーラ**を帰属に使う（GitHub が 2019-12 以降自動付与）。将来は PR API から粒度復元。blame が squash を指す前提で設計。

### 6. 開発者アイデンティティのエイリアシング

- **問題**: 同一開発者が複数 `name/email`（業務/個人メール、表記ゆれ、noreply）。コントリビュータ数が水増しされ **bus factor を過大評価**。
- **対策**: **`.mailmap`** で canonical identity に正規化（`git log --use-mailmap` / `%aN %aE`）。ownership/bus-factor 計算の**前**に必ず実行。`.mailmap` がなければヒューリスティッククラスタリングを提案（手動補正前提）。

### 7. Bot コミット

- **問題**: dependabot/renovate/github-actions（`[bot]` サフィックス）が大量コミット生成。author/churn/ownership を歪める。さらに**括弧なしの機械アカウント**が実在する: storybook-bot（リリースごとにバージョンファイルを書き換え、churn 首位を占拠 — [docs/11](./11-validation-methodology.md) addendum「Known contaminant」）、Angular Robot（依存更新のみ 1,200 コミット/2年）。
- **対策**: `[bot]` サフィックス・既知 bot リスト・`noreply` マッチに加え、**名前末尾の独立トークン** `-bot`/`_bot`/`.bot`（`(^|[-_.])(ro)?bot$`）と**メールローカル部末尾**の `-bot@`/`+…-bot@`/`-robot@`（`[-+](ro)?bot@`）で除外。churn/ownership 計算**前**に。除外した bot コミット数を表示。
- **部分文字列一致は使わない**: 実在の反例 — `stevenprobot@gmail.com`（人間）、`kfch@universal-robots.com`（ドメイン側）、"Jan Bot"（実在人名。名前側で空白区切りを対象外にする理由）、姓 Talbot/Abbot。誤除外は churn だけでなく ownership/bus factor からその人を消す。
- 人手のリリーススクリプト等、bot 判定を通り抜ける値バンプは AST 検証の `value-only` 判定が捕捉する（[04-metrics.md](./04-metrics.md) §C-2）。

### 8. Shallow clone / 浅い履歴

- **問題**: CI の `fetch-depth: 1` 等で履歴が浅いと churn/coupling/age が全て壊れる。CodeScene のユーザー不満にも「データ品質依存」がある。
- **対策**: 起動時に履歴の深さを検査し、浅ければ**明確に警告**（`git rev-list --count` 等）。CI ドキュメントで full clone を案内。

### 9. ソース中の生の NUL バイト → git がバイナリ扱いする

- **問題**: `` `${a}\0${b}` `` のようなキー区切りを**エスケープではなく生の NUL**
  としてソースに書くと、git はそのファイルをバイナリと判定する。
  `git log --numstat` は追加/削除行を `-` で返すので、**そのファイルだけ churn が
  丸ごと欠落**する。差分がレビューできなくなる副作用もある。
- **対策**: ソースには必ず `\0` エスケープで書く。dowsing 自身の
  `metrics/coupling.ts` ほか 2 ファイルがこれに該当していた（2026-07 修正）。
- 補足: `--numstat` の `-` は本物のバイナリでも来るので、パーサ側は `null` として
  扱い、行数不明として集計から外す（実装済み）。

### 10. AST の span は UTF-16 コードユニット単位

- **問題**: oxc（および ESTree 系一般）が返す `start`/`end` は UTF-16
  コードユニットのオフセット。`[...source]` はコードポイント単位に分割するので、
  サロゲートペア（絵文字など）が 1 個あるごとに 1 つずつ位置がずれる。
  コメント範囲のマスクがずれ、**コメント行を実コードとして数えてしまう**。
- **対策**: `source.split("")`（UTF-16 単位）を使う。絵文字を含むソースで
  LoC が変わることを回帰テストで固定する。
- 発見経路: Vite+ 導入で型ありリント（`typescript/no-misused-spread`）を
  有効にした初回。文字列への spread を「絵文字を壊しうる」と警告してきた。

## 横断する原則: 透明性

- これらの除外・補正は**すべて出力に明示**する（「312 merge / 47 bot / 18 format-only コミットを除外」）。
- silent な除外は「全部見た」という誤解を生む。dowsing の「正直さ」原則の実践。

## 実装チェックリスト（git collector）

- [ ] `--no-merges` でマージ除外
- [ ] `%aN/%aE`（mailmap 適用）で author 取得
- [ ] `-M`/`-C` でリネーム/コピー検出
- [ ] `.git-blame-ignore-revs` を読んで除外
- [ ] bot コミット除外（`[bot]` 等）
- [ ] 空白/フォーマットのみコミットの検出・除外
- [ ] 50ファイル超 changeset を coupling から除外
- [ ] generated/vendored/lockfile を対象から除外
- [ ] shallow clone を検出して警告
- [ ] すべての除外件数を集計し出力に表示
