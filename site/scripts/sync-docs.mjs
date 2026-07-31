// docs/ が唯一の情報源。サイトビルド時にそのまま取り込む（二重管理を避ける）。
// ファイル名を保つので docs 内の相互リンク（./00-vision.md 形式）がそのまま動く。
import { cp, mkdir, rm, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "../..");
const src = join(repoRoot, "docs");
const dest = join(here, "../design");
const REPO = "https://github.com/yhay81/dowse/tree/main";

await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
await cp(src, dest, { recursive: true });

const entries = await readdir(dest);

for (const name of entries) {
  if (!name.endsWith(".md")) continue;
  const path = join(dest, name);
  let content = await readFile(path, "utf8");

  // docs/ からリポジトリ内の他ディレクトリを指すリンク（../packages/… など）は
  // サイト上では解決できないので GitHub へ向ける。
  // ディレクトリを列挙すると新しい参照先を足すたびに dead link で落ちるので、
  // 「../ で始まり docs/ 以外を指す」ものをまとめて対象にする。
  content = content.replace(
    /\]\(\.\.\/(?!docs\/)([^)]+)\)/g,
    (_match, rest) => `](${REPO}/${String(rest).replace(/\/$/, "")})`,
  );

  await writeFile(path, content);
}

// docs/README.md は VitePress では index.md として扱う
if (entries.includes("README.md")) {
  const content = await readFile(join(dest, "README.md"), "utf8");
  await writeFile(join(dest, "index.md"), content);
  await rm(join(dest, "README.md"));
}

console.log(`synced ${entries.length} design docs → site/design/`);
