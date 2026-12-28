import { describe, expect, it } from "vitest";
import { LEAD_ICON } from "../search/fitChips";
import { LEAD_GAP, LEAD_SPLIT } from "../search/fitLead";
import { appCss } from "../test/appCss";
import { flatRules } from "../test/flatCss";

// 查找框最前面的纸签、收成钮的查找框与张数图标（design/ui-system/main-window-material.md“顶栏”）：jsdom 不做布局，这里锁住几条声明。
const rules = flatRules(appCss);
const selectorOf = (rule: string) => rule.slice(0, rule.indexOf("{")).trim();
const declarationsOf = (rule: string) =>
  rule
    .slice(rule.indexOf("{") + 1, -1)
    .split(";")
    .filter((decl) => decl.includes(":"))
    .map((decl) => {
      const [name, ...rest] = decl.split(":");
      return [name!.trim(), rest.join(":").trim()] as const;
    });
const declarations = (selector: string) =>
  new Map(rules.filter((rule) => selectorOf(rule) === selector).flatMap(declarationsOf));

describe("查找框最前面的文件夹", () => {
  it("智能文件夹是浮起的纸签，普通文件夹平放", () => {
    const smart = declarations(".search-lead");
    expect(smart.get("background")).toBe("var(--btn-face)");
    // 嵌在槽里只有 4 px 的空：细线加近处一层投影，不落到槽口上。离开槽、放在纸上时才是标准按钮的投影。
    expect(smart.get("box-shadow")!.replace(/\s+/g, " ")).toBe("0 0 0 0.5px var(--line-2), var(--seg-lift)");
    expect(
      declarations(".topbar[data-folded] > .search-lead:not([data-state-tone], .is-place)").get("box-shadow"),
    ).toBe("var(--btn-lift)");
    const place = declarations(".search-lead.is-place");
    expect(place.get("background")).toBe("none");
    expect(place.get("box-shadow")).toBe("none");
    expect(place.get("cursor")).toBe("default");
  });

  it("左边内缩与右边一样 4 px，最宽 760；放大镜跟在后面，卡片开着多出焦点占位元素时也不挪", () => {
    const search = declarations(".topbar > .search:has(> .search-lead)");
    expect(search.get("max-width")).toBe("760px");
    expect(search.get("padding-left")).toBe("4px");
    const icon = declarations(".topbar > .search > .search-lead ~ .search-icon");
    expect(icon.get("position")).toBe("static");
    expect(icon.get("margin")).toBe("0 2px");
    expect(LEAD_ICON).toBe(16 + 2 * 2);
    expect(rules.filter((rule) => selectorOf(rule).includes(".search-lead +"))).toEqual([]);
  });

  it("几段之间的空与 fitLead.ts 算的一致，收起的几段只留着量宽度", () => {
    const saved = declarations(".search-lead-saved");
    expect(saved.get("gap")).toBe(`${LEAD_GAP}px`);
    expect(declarations(".search-lead .smart-folder-query").get("gap")).toBe(`${LEAD_GAP}px`);
    expect(saved.get("border-left")).toBe("1px solid var(--line-2)");
    const px = (prop: string) => parseInt(saved.get(prop)!, 10);
    expect(px("margin-left") + 1 + px("padding-left")).toBe(LEAD_SPLIT);
    // 12 px 的字和 13 px 的名字落在同一条基线上。
    expect(saved.get("padding-top")).toBe("2px");
    const collapsed = declarations(".search-lead [data-collapsed]");
    expect(collapsed.get("position")).toBe("absolute");
    expect(collapsed.get("visibility")).toBe("hidden");
  });

  it("范围不可用用警告底色和文字色，未连接是灰的，两样都不浮起", () => {
    const invalid = declarations('.search-lead[data-state-tone="invalid"]');
    expect(invalid.get("background")).toBe("var(--warn-soft)");
    expect(invalid.get("box-shadow")).toMatch(/^inset /);
    const parts = ":is(.search-lead-icon, .search-lead-scope, .search-lead-chevron-box)";
    expect(declarations(`.search-lead[data-state-tone="invalid"] ${parts}`).get("color")).toBe("var(--warn-strong)");
    expect(invalid.get("box-shadow")).toContain("0 0 0 0.5px");
    const offline = declarations('.search-lead[data-state-tone="offline"]');
    expect(offline.get("background")).toBe("var(--surface-2)");
    expect(offline.get("box-shadow")).toBe("inset 0 0 0 0.5px var(--line-2)");
  });

  it("提示文字与其他输入框同色，没有条件时条件那一排不占间距", () => {
    expect(declarations(".topbar > .search .search-field input::placeholder").get("color")).toBe("var(--ink-2)");
    expect(declarations(".topbar > .search > .search-chips:empty").get("display")).toBe("none");
  });

  it("收成钮后只剩图标时图标画 16，仍按 14 占位，来回拉窗口写的一样", () => {
    const icon = declarations(".topbar[data-folded] > .search-lead[data-bare] > .search-lead-icon > svg");
    expect(icon.get("width")).toBe("16px");
    expect(icon.get("margin")).toBe("-1px");
  });

  it("焦点在纸签上时槽不亮", () => {
    expect(declarations(".topbar > .search:has(> .search-lead:focus)").get("box-shadow")).toBe("var(--well-inset)");
  });
});

describe("顶栏在任何宽度下都只有一行", () => {
  it("没有哪条规则让顶栏换行或改高度", () => {
    const bar = rules.filter((rule) =>
      /^\.(?:k-page-topbar|topbar)(\.is-[a-z]+|\[[^\]]+\]|:not\([^)]*\))*$/.test(selectorOf(rule)),
    );
    expect(bar.length).toBeGreaterThan(1);
    const names = bar.flatMap(declarationsOf).map(([name, value]) => `${name}: ${value}`);
    expect(names.filter((decl) => /^(flex-wrap|flex-flow|max-height)/.test(decl))).toEqual([]);
    const heights = names.filter((decl) => /^(min-)?height:/.test(decl));
    expect(heights).toEqual(["height: var(--page-topbar-h)", "min-height: var(--page-topbar-h)"]);
  });

  it("查找框收起时藏起，展开后盖住前面那一段与导入，窗口按钮留着", () => {
    expect(declarations(".topbar[data-folded]:not([data-finding]) > .search").get("display")).toBe("none");
    expect(declarations(".topbar[data-finding] > .search").get("max-width")).toBe("none");
    const covered = rules.find((rule) => selectorOf(rule).startsWith(".topbar[data-finding] > :not(.search"));
    expect(covered).toContain(".topbar-tools > :not(.k-win-ctrls)");
    expect(covered).toContain("display: none");
  });
});

describe("查找框里的智能文件夹", () => {
  it("收图范围的眉栏给名称留足一行和间距", () => {
    expect(declarations(".smart-folder-scope > .k-section-label").get("flex")).toBe("none");
    expect(declarations(".smart-folder-scope").get("gap")).toBe("8px");
  });

  it("张数前给 12 px 的图标留出位置，图标在菜单按钮里", () => {
    expect(declarations(".search-extras .result-count-wrap").get("padding-left")).toBe("14px");
    expect(declarations(".search-extras .result-count-menu > svg").get("position")).toBe("absolute");
  });
});
