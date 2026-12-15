import { describe, expect, it } from "vitest";
import { appCss } from "../test/appCss";
import { flatRules } from "../test/flatCss";

// 编辑中与新建草稿的样子（Item #176 PR 2/2）：jsdom 不做布局，这里锁住几条声明。
const rules = flatRules(appCss);
const declarations = (selector: string) =>
  new Map(
    rules
      .filter((rule) => rule.slice(0, rule.indexOf("{")).trim() === selector)
      .flatMap((rule) => rule.slice(rule.indexOf("{") + 1, -1).split(";"))
      .filter((decl) => decl.includes(":"))
      .map((decl) => {
        const [name, ...rest] = decl.split(":");
        return [name!.trim(), rest.join(":").trim()] as const;
      }),
  );

describe("编辑中的一行", () => {
  it("选中的短条换成强调色虚线，改条件的行与占位行一样", () => {
    const bar = declarations(":is(.smart-folder-row, .smart-folder-placeholder)[data-editing][aria-current]::after");
    expect(bar.get("background")).toBe(
      "repeating-linear-gradient(to bottom, var(--accent) 0 2px, transparent 2px 4px)",
    );
  });

  it("小铅笔紧跟名字，张数仍靠右", () => {
    expect(declarations("[data-editing] > .sidebar-label").get("flex")).toBe("0 1 auto");
    expect(declarations(".smart-folder-editing-mark").get("margin-right")).toBe("auto");
    expect(declarations(".smart-folder-editing-mark").get("color")).toBe("var(--accent-strong)");
  });

  it("选中时放大镜随整个图标变色：只在没选中的行与名字框里深一档", () => {
    const deeper = rules.filter((rule) => rule.includes("--ki-b: var(--ink-2)"));
    expect(deeper).toHaveLength(1);
    expect(deeper[0]).toContain(":is(.smart-folder-row, .sidebar-name):not([aria-current])");
  });
});

describe("查找框旁的名字", () => {
  it("长名在 160 px 处省略，图标不缩", () => {
    expect(declarations(".smart-folder-edit-name").get("max-width")).toBe("160px");
    expect(declarations(".smart-folder-edit-name").get("min-width")).toBe("0");
    expect(declarations(".smart-folder-edit-name > svg").get("flex")).toBe("none");
  });
});
