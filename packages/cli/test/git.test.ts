import { beforeAll, afterAll, describe, expect, it } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectGitHistory, parseGitLogStream } from "../src/core/git/log.js";
import { computeChurn } from "../src/core/metrics/churn.js";

let repo: string;
let commitIndex = 0;

function git(args: string[], env: Record<string, string> = {}): string {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

async function commit(
  message: string,
  opts: { author?: string; email?: string } = {},
): Promise<void> {
  commitIndex += 1;
  const date = `2026-01-${String(commitIndex).padStart(2, "0")}T12:00:00+09:00`;
  const author = opts.author ?? "Alice";
  const email = opts.email ?? "alice@example.com";
  git(["add", "-A"]);
  git(["commit", "-m", message, "--allow-empty"], {
    GIT_AUTHOR_NAME: author,
    GIT_AUTHOR_EMAIL: email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: author,
    GIT_COMMITTER_EMAIL: email,
    GIT_COMMITTER_DATE: date,
  });
}

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "dowsing-git-test-"));
  git(["init", "-b", "main"]);
  git(["config", "user.name", "Alice"]);
  git(["config", "user.email", "alice@example.com"]);

  // 1: a.ts 作成
  await writeFile(join(repo, "a.ts"), "export const a = 1;\n");
  await commit("add a");
  // 2: b.ts 作成
  await writeFile(join(repo, "b.ts"), "export const b = 1;\n");
  await commit("add b");
  // 3: a.ts 変更（Bob）
  await appendFile(join(repo, "a.ts"), "export const a2 = 2;\n");
  await commit("update a", { author: "Bob", email: "bob@example.com" });
  // 4: b.ts → c.ts リネーム
  git(["mv", "b.ts", "c.ts"]);
  await commit("rename b to c");
  // 5: c.ts 変更
  await appendFile(join(repo, "c.ts"), "export const c = 3;\n");
  await commit("update c");
  // 6: bot コミット（a.ts 変更）
  await appendFile(join(repo, "a.ts"), "export const bot = 1;\n");
  await commit("chore(deps): bump", {
    author: "renovate[bot]",
    email: "29139614+renovate[bot]@users.noreply.github.com",
  });
  // 7: 空白のみコミット（a.ts の 2 行目にインデントを足すだけ）
  await writeFile(
    join(repo, "a.ts"),
    "export const a = 1;\n  export const a2 = 2;\nexport const bot = 1;\n",
  );
  await commit("chore: format");
  // 8: lockfile コミット（除外パス）
  await writeFile(join(repo, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  await commit("update lockfile");
  // 9: マージコミット（--no-merges で除外され、カウントされる）
  git(["checkout", "-b", "feature"]);
  await writeFile(join(repo, "d.ts"), "export const d = 1;\n");
  await commit("add d on feature");
  git(["checkout", "main"]);
  git(["merge", "--no-ff", "feature", "-m", "merge feature"], {
    GIT_AUTHOR_DATE: "2026-01-20T12:00:00+09:00",
    GIT_COMMITTER_DATE: "2026-01-20T12:00:00+09:00",
  });
  // 10: 括弧なし機械アカウント（storybook-bot 実例）— bot として除外されること
  await writeFile(join(repo, "version.ts"), "export const v = '1.0.1';\n");
  await commit('Bump version from "1.0.0" to "1.0.1" [skip ci]', {
    author: "storybook-bot",
    email: "32066757+storybook-bot@users.noreply.github.com",
  });
  // 11: robot 型メール（Angular Robot 実例）— bot として除外されること
  await appendFile(join(repo, "version.ts"), "export const meta = 'x';\n");
  await commit("build: update deps", {
    author: "Angular Robot",
    email: "angular-robot@google.com",
  });
  // 12: メールに 'bot' を部分文字列として含む人間（実在の反例）— 除外されないこと
  await writeFile(join(repo, "e.ts"), "export const e = 1;\n");
  await commit("fix: real work", {
    author: "Boy Steven",
    email: "stevenprobot@gmail.com",
  });
}, 30000);

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("collectGitHistory", () => {
  it("落とし穴対策込みで履歴を収集する", async () => {
    const history = await collectGitHistory(repo, { since: "2020-01-01" });

    expect(history.shallow).toBe(false);
    expect(history.exclusions.merges).toBe(1);
    // renovate[bot]（括弧付き）+ storybook-bot（括弧なし）+ Angular Robot
    expect(history.exclusions.bots).toBe(3);
    expect(history.exclusions.formatOnly).toBe(1);

    const subjects = history.commits.map((c) => c.subject);
    expect(subjects).not.toContain("merge feature");
    expect(subjects).not.toContain("chore(deps): bump");
    expect(subjects).not.toContain("chore: format");
    expect(subjects).not.toContain(
      'Bump version from "1.0.0" to "1.0.1" [skip ci]',
    );
    expect(subjects).not.toContain("build: update deps");
    expect(subjects).toContain("add d on feature");
    // 'bot' を部分文字列として含むだけの人間は除外しない
    expect(subjects).toContain("fix: real work");

    // lockfile は除外パス
    const allPaths = history.commits.flatMap((c) => c.files.map((f) => f.path));
    expect(allPaths).not.toContain("pnpm-lock.yaml");
  });

  it("既定は固有時間モード: 直近 N 変更単位で窓を切る", async () => {
    const h = await collectGitHistory(repo, { maxCommits: 2 });
    expect(h.commits).toHaveLength(2);
    expect(h.since).toBeNull();
    expect(h.until).toBeNull();
    expect(h.windowCommits).toBe(2);
    // 新しい順で、除外(bot/format-only)を数えた後の直近 2 件だけが残る
    const subjects = h.commits.map((c) => c.subject);
    expect(subjects).toEqual(["fix: real work", "add d on feature"]);
  });

  it("since / until を明示するとカレンダーモードになる", async () => {
    const h = await collectGitHistory(repo, { since: "2020-01-01" });
    expect(h.since).toBe("2020-01-01");
    expect(h.windowCommits).toBeNull();
  });

  it("リネームを追跡して churn を現在パスへ統合する", async () => {
    const history = await collectGitHistory(repo, { since: "2020-01-01" });
    const churn = computeChurn(history);

    // b.ts の履歴（作成1回）+ リネーム + c.ts 変更 = c.ts に 3 コミット統合
    expect(churn.get("c.ts")?.commits).toBe(3);
    expect(churn.has("b.ts")).toBe(false);

    // a.ts: 作成 + Bob 変更（bot/format-only は除外済み）
    const a = churn.get("a.ts");
    expect(a?.commits).toBe(2);
    expect(a?.authors).toBe(2);
    expect((a?.firstSeen ?? "") < (a?.lastChanged ?? "")).toBe(true);
  });
});

describe("parseGitLogStream のチャンク境界", () => {
  const HEADER = ["h1", "2026-01-01 00:00:00 +0900", "作者", "a@example.com"];

  function tokens(subject: string): string {
    return `C\0${HEADER.join("\0")}\0${subject}\n1\t0\tsrc/日本語.ts\0`;
  }

  /** 1 バイトずつ Buffer に切って流す（最悪のチャンク境界） */
  async function* byteByByte(text: string): AsyncGenerator<Buffer> {
    const buf = Buffer.from(text, "utf8");
    for (const byte of buf) yield Buffer.from([byte]);
  }

  it("マルチバイト文字がチャンク境界で分割されても壊れない", async () => {
    // Buffer#toString("utf8") をチャンクごとに呼ぶと、境界にまたがった
    // UTF-8 シーケンスが U+FFFD に化ける。著者名が化けると mailmap も外れる
    const commits = await parseGitLogStream(
      byteByByte(tokens("セッション失効時の再ログインを修正")),
    );
    expect(commits).toHaveLength(1);
    expect(commits[0]?.subject).toBe("セッション失効時の再ログインを修正");
    expect(commits[0]?.authorName).toBe("作者");
    expect(commits[0]?.files[0]?.path).toBe("src/日本語.ts");
    expect(JSON.stringify(commits)).not.toContain("�");
  });

  it("1 チャンクに全部入っていても同じ結果になる", async () => {
    const text = tokens("同じ内容");
    const whole = await parseGitLogStream(
      (async function* () {
        yield Buffer.from(text, "utf8");
      })(),
    );
    const split = await parseGitLogStream(byteByByte(text));
    expect(whole).toEqual(split);
  });
});
