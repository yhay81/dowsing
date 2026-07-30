#!/usr/bin/env node
import { Command } from "commander";
import { runAnalyze } from "./analyze.js";

const program = new Command();

program
  .name("yacs")
  .description(
    "Behavioral code analysis for TypeScript monorepos — hotspot / coupling / risk",
  )
  .version("0.0.0");

program
  .command("analyze")
  .description("ワークスペースを解析して yacs.json を生成する（Phase 0: 発見のみ）")
  .argument("[dir]", "解析対象ディレクトリ", ".")
  .option("--json", "yacs.json を標準出力へ", false)
  .action(async (dir: string, opts: { json: boolean }) => {
    await runAnalyze(dir, opts);
  });

await program.parseAsync();
