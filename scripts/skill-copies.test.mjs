// Codex 读 .agents/skills/，Claude Code 读 .claude/skills/。两边都有的技能是同一份的复制（Windows 检出不用符号链接），
// 更新一边时另一边要一起换，见 docs/agents/board.md。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CODEX = join(ROOT, ".agents/skills");
const CLAUDE = join(ROOT, ".claude/skills");

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name).slice(dir.length + 1))
    .sort();

describe("两份技能目录", () => {
  it("两边都有的技能，内容逐个文件相同", () => {
    const shared = readdirSync(CODEX).filter((name) => readdirSync(CLAUDE).includes(name));
    expect(shared.length).toBeGreaterThan(0);
    const differ = shared.flatMap((name) => {
      const a = join(CODEX, name);
      const b = join(CLAUDE, name);
      if (statSync(a).isDirectory()) {
        const left = files(a);
        const right = files(b);
        if (left.join("\n") !== right.join("\n")) return [`${name}: 文件清单不同`];
        return left
          .filter((file) => !readFileSync(join(a, file)).equals(readFileSync(join(b, file))))
          .map((file) => `${name}/${file}`);
      }
      return readFileSync(a).equals(readFileSync(b)) ? [] : [name];
    });
    expect(differ).toEqual([]);
  });
});
