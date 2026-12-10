import { describe, expect, it } from "vitest";

// 复选框只用 src/ui/Checkbox.tsx（design/ui-system/checkbox.md）：原生复选框的勾选色、尺寸和热区都由浏览器决定。
const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// 还没换过来的文件，各写理由；换完一个就删一个。
const ALLOWLIST: Record<string, string> = {
  "src/settings/Backup.tsx": "PR #1135 正在重写这个文件，合入后在同一个 PR 里换成勾选列表",
};

const srcPath = (key: string) => key.replace(/^\.\//, "src/ui/").replace(/^\.\.\//, "src/");
const NATIVE = /type\s*=\s*["'{]\s*["']?checkbox["']?/;

describe("原生复选框", () => {
  it("只在登记的文件里出现", () => {
    const offenders = Object.entries(sources)
      .filter(([key, source]) => NATIVE.test(source) && !(srcPath(key) in ALLOWLIST))
      .map(([key]) => srcPath(key));
    expect(offenders).toEqual([]);
  });

  it("登记的文件还在用原生复选框", () => {
    const stale = Object.keys(ALLOWLIST).filter((path) => {
      const entry = Object.entries(sources).find(([key]) => srcPath(key) === path);
      return !entry || !NATIVE.test(entry[1]);
    });
    expect(stale).toEqual([]);
  });
});
