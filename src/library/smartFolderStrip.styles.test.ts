import { describe, expect, it } from "vitest";
import { appCss } from "../test/appCss";
import { flatRules } from "../test/flatCss";

// 查找框里的条件条与张数图标（Item #176 PR 2/2）：jsdom 不做布局，这里锁住几条声明。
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

describe("查找框里的智能文件夹", () => {
  it("收图范围的眉栏给名称留足一行和间距", () => {
    expect(declarations(".smart-folder-scope > .k-section-label").get("flex")).toBe("none");
    expect(declarations(".smart-folder-scope").get("gap")).toBe("8px");
  });

  it("条件条最多占查找框四成，放不下的条件块在末尾省略，条件块是浅色、不能删的", () => {
    expect(declarations(".search-lead").get("max-width")).toBe("40%");
    expect(declarations(".search-lead").get("min-width")).toBe("0");
    const query = declarations(".search-lead > .smart-folder-query");
    expect(query.get("text-overflow")).toBe("ellipsis");
    expect(query.get("white-space")).toBe("nowrap");
    expect(declarations(".search-lead > .smart-folder-query > span").get("background")).toBe("var(--surface-2)");
  });

  it("范围不可用时条件条用警告底色和文字色", () => {
    const invalid = declarations(".search-lead[data-invalid]");
    expect(invalid.get("background")).toBe("var(--warn-soft)");
    expect(invalid.get("color")).toBe("var(--warn-strong)");
  });

  it("优先收起条件，保留范围", () => {
    expect(declarations(".search-lead > .smart-folder-scope").get("flex")).toBe("none");
    expect(declarations(".search-lead > .smart-folder-scope").get("max-width")).toBe("calc(100% - 26px)");
  });
  it("首个条件也能整块省略，窄窗不露出半个引号", () => {
    const leading = declarations(".search-lead > .smart-folder-query::before");
    expect(leading.get("content")).toBe('""');
    expect(leading.get("display")).toBe("inline-block");
    expect(leading.get("width")).toBe("0");
  });
  it("张数前给 12 px 的图标留出位置，图标在菜单按钮里", () => {
    expect(declarations(".search-extras .result-count-wrap").get("padding-left")).toBe("14px");
    expect(declarations(".search-extras .result-count-menu > svg").get("position")).toBe("absolute");
  });
});
