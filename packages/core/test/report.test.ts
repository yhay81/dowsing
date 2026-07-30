import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildReport } from "../src/report.js";
import { yacsReportSchema } from "../src/model/schema.js";

const here = dirname(fileURLToPath(import.meta.url));
const sampleRoot = join(here, "../../../examples/sample-monorepo");

describe("buildReport", () => {
  it("スキーマに適合した yacs.json を生成する（ゴールデン）", async () => {
    const report = await buildReport(sampleRoot, {
      now: new Date("2026-07-31T00:00:00.000Z"),
      toolVersion: "0.0.0-test",
    });
    expect(yacsReportSchema.safeParse(report).success).toBe(true);
    // 環境依存の絶対パスを除いてスナップショット
    const { repoRoot: _repoRoot, ...meta } = report.meta;
    expect({ ...report, meta }).toMatchInlineSnapshot(`
      {
        "meta": {
          "generatedAt": "2026-07-31T00:00:00.000Z",
          "toolVersion": "0.0.0-test",
        },
        "schemaVersion": 0,
        "workspace": {
          "manager": "pnpm",
          "packages": [
            {
              "hasTsconfig": true,
              "name": "@sample/app",
              "private": true,
              "relDir": "packages/app",
              "version": "0.1.0",
            },
            {
              "hasTsconfig": true,
              "name": "@sample/lib",
              "private": true,
              "relDir": "packages/lib",
              "version": "0.1.0",
            },
          ],
          "tools": {
            "nx": false,
            "turborepo": true,
          },
        },
      }
    `);
  });
});
