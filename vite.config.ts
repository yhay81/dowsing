import { defineConfig } from "vite-plus";

// Vite+ がツールチェーン全体（Vite / Vitest / Rolldown / tsdown / Oxlint / Oxfmt /
// タスクランナー）を束ねる。ルートには共有設定だけを置き、ビルド固有の設定は
// 各パッケージの vite.config.ts に持たせる。
export default defineConfig({
  // pre-commit フック（.vite-hooks/pre-commit）から呼ばれる。
  // ステージされたファイルだけを整形・修正する
  staged: {
    "*": "vp check --fix",
  },

  lint: {
    plugins: ["typescript", "vitest"],
    // 型ありリントと型チェックを tsgolint（TypeScript Go）で回す。
    // これまで各パッケージで tsc を個別に叩いていたのを置き換える。
    //
    // ⚠️ 実行前に `vp run -r build` が要る。パッケージ間の型は
    // dist/index.d.mts 経由で解決されるので、dist が無いと @dowse/core からの
    // import がすべて any になり、TS7006 が大量に出る。
    // ルートの check / typecheck スクリプトはビルドを前置している。
    options: {
      typeAware: true,
      typeCheck: true,
    },
    ignorePatterns: [
      "**/dist/**",
      // 解析対象として意図的に素朴に書いてあるフィクスチャ
      "examples/**",
      // docs/ からビルド時に生成される
      "site/design/**",
      "site/.vitepress/cache/**",
    ],
    rules: {
      // CLI なので標準出力への書き出しが本体。console は許可する
      "no-console": "off",
    },
  },

  fmt: {
    ignorePatterns: [
      "**/dist/**",
      "site/design/**",
      "site/.vitepress/cache/**",
    ],
    // oxfmt の既定は 100。このリポジトリは日本語コメントを含めて 80 桁で
    // 書かれているので、フォーマッタ導入で全ファイルを組み替えないよう合わせる
    printWidth: 80,
    sortPackageJson: true,
  },
});
