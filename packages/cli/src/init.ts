import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import pc from "picocolors";
import { READING_URL } from "./core/index.js";

/**
 * `dowsing init` — このリポジトリで作業するエージェントに dowsing の存在を教える。
 *
 * skill はユーザーが自分のホストに入れるものなので、**dowsing を既に知っている人**にしか
 * 届かない。一方 `AGENTS.md` はリポジトリに乗って伝播し、そこで動く**あらゆるホストの
 * エージェント**が読む。新しく入った人のエージェントも、CI 上のエージェントも読む。
 *
 * だから増やすべき導線はこちらで、しかも 1 回書けば済むように 1 コマンドにする。
 */

/** 追記するブロック。既に入っているかの判定にも使う */
const MARKER = "<!-- dowsing -->";

function block(): string {
  return `${MARKER}
## リファクタの優先順位

このリポジトリでは **dowsing** で「どこから直すと効くか」を決めます。
静的解析の警告を上から潰すのではなく、**頻繁に変更され、かつ複雑な**コードを優先します。

\`\`\`bash
npx -y dowsing hotspots --json     # 変更頻度 × 複雑度の上位
npx -y dowsing coupling --hidden   # 依存関係がないのに一緒に変わるパッケージ
npx -y dowsing why <a> <b>         # なぜ一緒に変わるのか（ファイル単位で）
npx -y dowsing diff origin/main    # 変更前後で複雑度が実際にどう動いたか
\`\`\`

- コマンドとオプションの正本は \`npx -y dowsing --help\`。記憶で書かずに読んでください。
- **score 0 のファイルは提案しない**（誰も触っていないので直しても返りがない）。
- dowsing はコードを直しません。直すのはあなたで、直したあと \`dowsing diff\` で効果を測ります。
- 数値の読み方: ${READING_URL}
${MARKER}`;
}

export interface InitCommandOptions {
  cwd?: string;
  /** 書き込まずに内容だけ表示する */
  dryRun?: boolean;
  /** 追記先（既定: AGENTS.md） */
  file?: string;
}

export async function runInit(opts: InitCommandOptions): Promise<void> {
  const dir = opts.cwd ?? ".";
  const target = resolve(dir, opts.file ?? "AGENTS.md");
  const snippet = block();

  if (opts.dryRun === true) {
    process.stdout.write(`${snippet}\n`);
    return;
  }

  let existing = "";
  try {
    existing = await readFile(target, "utf8");
  } catch {
    // 無ければ作る
  }

  if (existing.includes(MARKER)) {
    // 何度実行しても増えない。既存のブロックを今の内容に置き換える
    const start = existing.indexOf(MARKER);
    const end = existing.indexOf(MARKER, start + MARKER.length);
    const updated =
      end === -1
        ? existing
        : existing.slice(0, start) +
          snippet +
          existing.slice(end + MARKER.length);
    if (updated === existing) {
      console.log(pc.dim(`${target} は最新です`));
      return;
    }
    await writeFile(target, updated);
    console.log(pc.green(`✓ ${target} の dowsing セクションを更新しました`));
    return;
  }

  const separator = existing === "" || existing.endsWith("\n\n") ? "" : "\n";
  await writeFile(target, `${existing}${separator}${snippet}\n`);
  console.log(
    pc.green(
      existing === ""
        ? `✓ ${target} を作成しました`
        : `✓ ${target} に dowsing セクションを追記しました`,
    ),
  );
  console.log(
    pc.dim(
      "  このリポジトリで動くエージェントは、ホストを問わずこれを読みます。\n" +
        "  内容を編集して構いません（次回の init は dowsing セクションだけを更新します）。",
    ),
  );
}
