// Windows 不分文件名大小写：`Ruler.tsx` 旁边再有 `ruler.ts`，`./ruler` 就可能读成另一个文件，只有 Windows 的构建才报错。
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** 导入时不写扩展名的模块里，只差大小写的几组。样式总带着扩展名导入，不算。 */
function clashes(files) {
  const modules = files.filter((file) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file));
  const groups = Map.groupBy(modules, (file) => file.replace(/\.[^./]+$/, "").toLowerCase());
  return [...groups.values()].filter((group) => new Set(group.map((file) => file.replace(/\.[^./]+$/, ""))).size > 1);
}

it("同一处没有只差大小写的两个模块", () => {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "src", "scripts", "design"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 1 << 26,
  }).split("\n");
  expect(files.length).toBeGreaterThan(1000);
  expect(clashes(files)).toEqual([]);
});

it("认得出只差大小写的模块，不误报同名的样式", () => {
  expect(clashes(["a/Ruler.tsx", "a/ruler.ts", "a/ruler.css", "b/ruler.ts"])).toEqual([["a/Ruler.tsx", "a/ruler.ts"]]);
  expect(clashes(["a/Wall.tsx", "a/wall.css", "a/Wall.test.tsx"])).toEqual([]);
});
