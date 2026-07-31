/**
 * 各パッケージの vite.config.ts が共有するタスク定義。
 *
 * vite.config.ts に書いたタスクは既定でキャッシュされる（package.json の
 * scripts はされない）ので、build / test はここで定義する。
 */

import type { UserConfig } from "vite-plus";

export const packageTasks = {
  build: {
    command: "vp pack",
  },
  test: {
    command: "vp test run",
  },
} satisfies NonNullable<NonNullable<UserConfig["run"]>["tasks"]>;
