// 前端的运行基线只有一个数：AGENTS.md 的 “Runtime baseline”、vite.config.ts 的 build.target、
// CI 冒烟测试固定的 windows-2022 镜像（WebView2 131）三处要一起改。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");

describe("运行基线", () => {
  it("AGENTS.md、vite.config.ts 与 CI 的 WebView2 版本是同一个数", () => {
    const agents = read("AGENTS.md").match(/baseline is Chromium (\d+)/)?.[1];
    const vite = read("vite.config.ts").match(/target:\s*["']chrome(\d+)["']/)?.[1];
    const ci = [read(".github/workflows/ci.yml"), read(".github/workflows/ci-app.yml")]
      .join("\n")
      .match(/WebView2 (\d+)）/)?.[1];
    expect({ vite, ci }).toEqual({ vite: agents, ci: agents });
    expect(agents).toMatch(/^\d+$/);
  });
});
