// Codex 读 .agents/skills/，Claude Code 读 .claude/skills/。两边是同一份技能的复制（Windows 检出不用符号链接），
// 更新一边时另一边要一起换，见 docs/agents/board.md。比较本身在 scripts/check-skills-sync.mjs，也能单独用 node 跑。
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { skillDrift } from "./check-skills-sync.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("两份技能目录", () => {
  it("跟踪的文件清单、模式与内容逐个相同，且都不是符号链接", () => {
    expect(skillDrift(ROOT)).toEqual([]);
  });
});
