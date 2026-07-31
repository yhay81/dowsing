// docs/ が唯一の情報源。サイトビルド時に Starlight 用へ変換して取り込む。
// ファイル名を保つので docs 内の相互リンク（./00-vision.md 形式）がそのまま動く。
import { cp, mkdir, rm, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "../..");
const src = join(repoRoot, "docs");
const dest = join(here, "../src/content/docs/design");
const REPO = "https://github.com/yhay81/dowse/tree/main";

/** サイドバーの並び順。docs のファイル名の数値順に対応させる */
const ORDER_BASE = 10;

await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
await cp(src, dest, { recursive: true });

const entries = (await readdir(dest)).filter((n) => n.endsWith(".md"));

for (const [index, name] of entries.sort().entries()) {
  const path = join(dest, name);
  let content = await readFile(path, "utf8");

  // 先頭の H1 を frontmatter の title に移す（Starlight は title を要求する）
  const heading = /^#\s+(.+?)\s*$/m.exec(content);
  const title = heading?.[1]?.replace(/^\d+\.\s*/, "") ?? name.replace(/\.md$/, "");
  if (heading !== null) {
    content = content.replace(heading[0], "").replace(/^\n+/, "");
  }

  // docs/ からリポジトリ内の他ディレクトリを指すリンクはサイト上で解決できないので
  // GitHub へ向ける
  content = content.replace(
    /\]\(\.\.\/((?:packages|templates|examples|plugin)\/[^)]*)\)/g,
    (_m, rest) => `](${REPO}/${String(rest).replace(/\/$/, "")})`,
  );

  // 相互リンクから .md を落とす（Starlight はパスで解決する）
  content = content.replace(/\]\(\.\/([\w-]+)\.md(#[^)]*)?\)/g, "](./$1$2)");

  const frontmatter = [
    "---",
    `title: ${JSON.stringify(title)}`,
    "sidebar:",
    `  order: ${ORDER_BASE + index}`,
    "---",
    "",
  ].join("\n");

  await writeFile(path, frontmatter + content);
}

// docs/README.md は設計セクションの索引にする
if (entries.includes("README.md")) {
  const readme = join(dest, "README.md");
  const content = await readFile(readme, "utf8");
  await writeFile(
    join(dest, "index.md"),
    content.replace(/^sidebar:\n  order: \d+$/m, "sidebar:\n  order: 0"),
  );
  await rm(readme);
}

console.log(`synced ${entries.length} design docs → site/src/content/docs/design/`);
