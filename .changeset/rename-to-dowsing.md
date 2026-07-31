---
"dowsing": minor
---

`dowse` から `dowsing` へ改称した。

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
