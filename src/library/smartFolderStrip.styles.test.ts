import { describe, expect, it } from "vitest";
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
    expect(smart.get("box-shadow")).toBe("var(--slip-lift)");
    const place = declarations(".search-lead.is-place");
    expect(place.get("background")).toBe("none");
    expect(place.get("box-shadow")).toBe("none");
    expect(place.get("cursor")).toBe("default");
    expect(declarations(".search-lead-icon").get("color")).toBe("var(--accent-strong)");
    expect(declarations(".search-lead.is-place > .search-lead-icon").get("color")).toBe("var(--ink-3)");
  });

  it("卡片开着时纸签仍浮着，只有按下时贴下去；焦点在纸签上时槽不亮", () => {
    const open = declarations(".search-lead[data-popup-open]");
    expect(open.get("background")).toBe("var(--btn-face-hover)");
    expect(open.has("box-shadow")).toBe(false);
    expect(declarations(".search-lead:active").get("box-shadow")).toBe("var(--btn-lift-press)");
    expect(declarations(".topbar > .search:has(> .search-lead:focus)").get("box-shadow")).toBe("var(--well-inset)");
  });

  it("收在外面只剩图标时与查找钮一样方，个数是角标，不撑宽查找钮", () => {
    const bare = declarations(".topbar[data-folded] > .search-lead[data-bare]");
    const find = declarations(".search-find");
    expect(bare.get("width")).toBe("var(--h-lg)");
    expect(find.get("width")).toBe("var(--h-lg)");
    expect(find.get("height")).toBe("var(--h-lg)");
    expect(find.get("position")).toBe("relative");
    const tight = appCss.split("@container main (width < 360px) {").slice(1).join("");
    const pair = /\.topbar\[data-folded\] > :is\(\.search-lead\[data-bare\], \.search-find\) \{([^}]*)\}/.exec(
      tight,
    )?.[1];
    expect(pair).toMatch(/\bwidth: 36px;[\s\S]*\bheight: 36px;/);
  });

  it("左边内缩与右边一样 4 px，最宽 760；放大镜跟在后面，卡片开着多出焦点占位元素时也不挪", () => {
    const search = declarations(".topbar > .search:has(> .search-lead)");
    expect(search.get("max-width")).toBe("760px");
    expect(search.get("padding-left")).toBe("4px");
    expect(declarations(".topbar > .search > .search-lead ~ .search-icon").get("position")).toBe("static");
    expect(rules.filter((rule) => selectorOf(rule).includes(".search-lead +"))).toEqual([]);
  });

  it("几段之间的空与 fitLead.ts 算的一致，收起的几段只留着量宽度", () => {
    const saved = declarations(".search-lead-saved");
    expect(saved.get("gap")).toBe(`${LEAD_GAP}px`);
    expect(declarations(".search-lead .smart-folder-query").get("gap")).toBe(`${LEAD_GAP}px`);
    expect(saved.get("border-left")).toBe("1px solid var(--line-2)");
    const px = (prop: string) => parseInt(saved.get(prop)!, 10);
    expect(px("margin-left") + 1 + px("padding-left")).toBe(LEAD_SPLIT);
    const collapsed = declarations(".search-lead [data-collapsed]");
    expect(collapsed.get("position")).toBe("absolute");
    expect(collapsed.get("visibility")).toBe("hidden");
  });

  it("范围不可用染一层警告底色、用警告文字色，未连接名字淡下去，两样仍是浮起的纸", () => {
    const invalid = declarations('.search-lead[data-state-tone="invalid"]');
    expect(invalid.get("background")).toBe("linear-gradient(var(--warn-soft), var(--warn-soft)), var(--btn-face)");
    expect(invalid.has("box-shadow")).toBe(false);
    const parts = ":is(.search-lead-icon, .search-lead-scope, .search-lead-chevron-box)";
    expect(declarations(`.search-lead[data-state-tone="invalid"] ${parts}`).get("color")).toBe("var(--warn-strong)");
    expect(declarations('.search-lead[data-state-tone="offline"]').size).toBe(0);
    const faded = '.search-lead[data-state-tone="offline"] :is(.search-lead-icon, .search-lead-name)';
    expect(declarations(faded).get("color")).toBe("var(--ink-2)");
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
