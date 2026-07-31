import { beforeAll, afterAll, describe, expect, it } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectGitHistory } from "../src/git/log.js";
import { computeChurn } from "../src/metrics/churn.js";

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
  repo = await mkdtemp(join(tmpdir(), "dowse-git-test-"));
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
}, 30000);

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("collectGitHistory", () => {
  it("落とし穴対策込みで履歴を収集する", async () => {
    const history = await collectGitHistory(repo, { since: "2020-01-01" });

    expect(history.shallow).toBe(false);
    expect(history.exclusions.merges).toBe(1);
    expect(history.exclusions.bots).toBe(1);
    expect(history.exclusions.formatOnly).toBe(1);

    const subjects = history.commits.map((c) => c.subject);
    expect(subjects).not.toContain("merge feature");
    expect(subjects).not.toContain("chore(deps): bump");
    expect(subjects).not.toContain("chore: format");
    expect(subjects).toContain("add d on feature");

    // lockfile は除外パス
    const allPaths = history.commits.flatMap((c) => c.files.map((f) => f.path));
    expect(allPaths).not.toContain("pnpm-lock.yaml");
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
