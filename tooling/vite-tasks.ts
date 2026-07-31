/**
 * 各パッケージの vite.config.ts が共有するタスク定義。
 *
 * vite.config.ts に書いたタスクは既定でキャッシュされる（package.json の
 * scripts はされない）ので、build / test はここで定義する。
 */

/**
 * test が build に依存するのは、`dowse` パッケージのテストが `@dowse/core` の
 * 型を import しており、型は dist/index.d.mts にしか無いため。実行時の値は
 * 使っていないが、型チェックが通らないと意味がないので依存として明示する。
 */
import type { UserConfig } from "vite-plus";

export const packageTasks = {
  build: {
    command: "vp pack",
  },
  test: {
    command: "vp test run",
    dependsOn: [{ task: "build", from: "dependencies" }],
  },
} satisfies NonNullable<NonNullable<UserConfig["run"]>["tasks"]>;
