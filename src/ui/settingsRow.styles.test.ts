import { describe, expect, it } from "vitest";
import settings from "../settings/settings.css?raw";
import fields from "./fields.css?raw";
import ui from "./uiCss";

/** 一条规则的声明（选择器须完全相同）。 */
function rule(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "m"))?.[1];
  if (body === undefined) throw new Error(`缺少规则 ${selector}`);
  return Object.fromEntries(
    body
      .split(";")
      .map((d) => d.split(/:(.*)/s).map((s) => s.trim()))
      .filter(([k]) => k),
  );
}
const px = (value: string) => Number(value.replace("px", ""));
/** `padding` 简写的上、下内边距。 */
const padding = (value: string) => {
  const [top, , bottom = top] = value.split(/\s+/).map(px);
  return [top, bottom];
};

describe("设置页顶上的分段页签", () => {
  it("一行放不下五段时折行：每段不截断、不缩窄，轨道不超过右栏", () => {
    expect(rule(settings, ".k-set-seg")).toMatchObject({ "flex-wrap": "wrap", width: "min(400px, 100%)" });
    expect(rule(settings, ".k-settings .k-seg-item").flex).toBe("1 0 auto");
  });
});

describe("settings row horizontal layout", () => {
  it("lets long left-hand text shrink while keeping a readable label width", () => {
    const text = rule(settings, ".k-set-row-main > .k-list-text");
    expect(text.flex).toBe("1 1 0");
    expect(text["min-width"]).toBe("12em");
  });

  it("allows right-hand controls to shrink only when the label floor requires it", () => {
    const end = rule(settings, ".k-set-row-main > .k-list-end");
    expect(end.flex).toBe("0 1 auto");
    expect(end["min-width"]).toBe("0");
    expect(end["max-width"]).toBe("70%");
  });

  it("keeps select triggers single-line at control height (--h) with ellipsis overflow", () => {
    const end = rule(settings, ".k-set-row-main > .k-list-end");
    const select = rule(settings, ".k-set-row-main > .k-list-end > .k-select");
    const baseSelect = rule(fields, ".k-select");
    const value = rule(fields, ".k-select-value");
    expect(end["white-space"]).toBeUndefined();
    expect(select.width).toBe("240px");
    expect(select["max-width"]).toBe("100%");
    expect(select["min-width"]).toBe("0");
    expect(baseSelect.height).toBe("var(--h)");
    expect(value["white-space"]).toBe("nowrap");
    expect(value.overflow).toBe("hidden");
    expect(value["text-overflow"]).toBe("ellipsis");
  });

  it("stacks select controls onto a full-width second line while keeping status beside the select", () => {
    const row = rule(settings, ".k-list-row.k-set-row");
    expect(row.container).toBe("settings-row / inline-size");

    const match = settings.match(/@container\s+settings-row\s*\(max-width:\s*(\d+)px\)\s*\{([\s\S]*?)\n\}/);
    expect(match).not.toBeNull();
    const breakpoint = Number(match![1]);
    // Above the breakpoint, horizontal row must still leave >= 200px for the select after
    // 24px horizontal padding, 28px icon, 24px gaps, and 12em (156px at 13px) label floor.
    expect(breakpoint - 24 - 28 - 24 - 12 * 13).toBeGreaterThanOrEqual(200);

    const block = match![2];
    const wrappedMain = rule(block, ".k-set-row-main:has(> .k-list-end > .k-select)");
    expect(wrappedMain["flex-wrap"]).toBe("wrap");

    const wrappedText = rule(block, ".k-set-row-main:has(> .k-list-end > .k-select) > .k-list-text");
    expect(wrappedText["min-width"]).toBe("0");

    const wrappedTitle = rule(block, ".k-set-row-main:has(> .k-list-end > .k-select) .k-list-title");
    expect(wrappedTitle["overflow-wrap"]).toBe("break-word");

    const wrappedEnd = rule(block, ".k-set-row-main:has(> .k-list-end > .k-select) > .k-list-end");
    expect(wrappedEnd.flex).toBe("1 0 100%");
    expect(wrappedEnd["max-width"]).toBe("100%");
    expect(wrappedEnd["flex-wrap"]).toBeUndefined();

    const wrappedSelect = rule(block, ".k-set-row-main:has(> .k-list-end > .k-select) > .k-list-end > .k-select");
    expect(wrappedSelect.flex).toBe("1 1 0");
    expect(wrappedSelect.width).toBe("auto");

    const indentMatch = settings.match(
      /@container\s+settings-row\s*\(min-width:\s*280px\)\s+and\s+\(max-width:\s*440px\)\s*\{([\s\S]*?)\n\}/,
    );
    expect(indentMatch).not.toBeNull();
    const indentedEnd = rule(
      indentMatch![1],
      ".k-set-row-main:has(> .k-list-icon):has(> .k-list-end > .k-select) > .k-list-end",
    );
    expect(indentedEnd["padding-left"]).toBe("40px");
  });
});

// jsdom 不排版，按样式表里的数字算设置行的高度（单位 px）。
// 设计系统 v2：每行只有图标、名称、控件，没有描述行；补充说明在悬停提示里，状态是控件左边的小字。
describe("设置行垂直居中（#218，设计系统 v2）", () => {
  const main = rule(settings, ".k-set-row-main");
  const [padTop, padBottom] = padding(main.padding);

  it("一行的最小高度正好放下 32 px 的控件，上下留白相等", () => {
    expect(padTop).toBe(padBottom);
    expect(padTop + 32 + padBottom).toBe(px(main["min-height"]));
    expect(main["align-items"]).toBe("center");
  });

  it("状态小字与控件同一行，不另占一行", () => {
    const meta = rule(ui, ".k-list-meta");
    expect(meta["text-overflow"]).toBeUndefined();
    expect(px(meta["font-size"])).toBe(12);
  });

  it("什么都没渲染的行下区域不占位，不把整行内容顶偏（“检查更新”一行偏上）", () => {
    expect(rule(settings, ".k-set-row-below-body:empty").display).toBe("none");
  });
});
