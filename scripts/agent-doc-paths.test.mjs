// 给代理读的文档里写到的仓库路径必须存在，免得文字跟着代码改名、搬家后悄悄过时。
// 只认反引号里、以仓库顶层目录开头的路径；带 `*`、`<…>`、`{…}`、`…` 的是写法示意，不查。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOP = /^(?:src|src-tauri|crates|scripts|docs|design|e2e|tools|\.github|\.agents|\.claude)\//;

const markdown = (dir) =>
  readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) =>
      join(entry.parentPath ?? entry.path, entry.name)
        .slice(ROOT.length + 1)
        .replaceAll("\\", "/"),
    );

// 文档指明“以后放这里”、目前还没有的路径，各写理由。
const NOT_YET = new Map([["docs/agents/kubai-icons.md: src/ui/icons/", "画出第一枚自绘图标时才建这个目录"]]);

export const DOCS = [
  "AGENTS.md",
  ...markdown(".claude/rules"),
  ...markdown("docs/agents"),
  ...markdown("design/ui-system"),
];

/** 文档里反引号中的仓库路径（去掉 `:行号` 与 `#锚点`）。 */
export function repoPaths(text) {
  const paths = [];
  for (const [, code] of text.matchAll(/`([^`\n]+)`/g)) {
    const path = code.trim().replace(/[:#].*$/, "");
    if (!TOP.test(path) || /[*<>{}…\s]|\.\.\./.test(path)) continue;
    paths.push(path);
  }
  return paths;
}

describe("代理文档里的路径", () => {
  it("都还在仓库里", () => {
    const missing = DOCS.flatMap((doc) =>
      repoPaths(readFileSync(join(ROOT, doc), "utf8"))
        .filter((path) => !existsSync(join(ROOT, path)))
        .map((path) => `${doc}: ${path}`),
    );
    const stale = [...NOT_YET.keys()].filter((entry) => !missing.includes(entry));
    expect({ missing: missing.filter((entry) => !NOT_YET.has(entry)), stale }).toEqual({ missing: [], stale: [] });
  });

  it("只取像路径的反引号内容", () => {
    expect(
      repoPaths("`src/a.ts:12` `npm run check` `src/**/*.css` `maint/<x>` `docs/b.md#锚` `.github/workflows/`"),
    ).toEqual(["src/a.ts", "docs/b.md", ".github/workflows/"]);
  });
});
