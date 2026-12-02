import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import css from "./capture-history.css?raw";

// 截图面板的删除按钮压在行的右上角（#731）。jsdom 不做布局，这里用样式表里的数值算出名称要让出的宽与高：
// 只要名称右边让出按钮伸进文字区的宽度、且至少高到按钮底边，读数与操作行就从按钮下方开始，不会被它压住。
// 真正的像素检查在 scripts/captureHistory.layout.test.mjs（Chromium）。
const px = (value: string | undefined) => {
  const match = value?.match(/^(-?\d+(?:\.\d+)?)px$/);
  if (!match) throw new Error(`expected a px value, got ${value}`);
  return Number(match[1]);
};

const item = cssRule(css, ".capture-history-item");
const remove = cssRule(css, ".capture-history-delete");
const name = cssRule(css, ".capture-history-item .capture-history-name");

describe("截图面板的行布局（#731）", () => {
  it("删除按钮压在行的右上角，尺寸由样式表写定", () => {
    expect(item.position).toBe("relative");
    expect(remove.position).toBe("absolute");
    expect(px(remove.width)).toBe(24);
    expect(px(remove.height)).toBe(24);
  });

  it("名称在右边让出删除按钮伸进文字区的宽度", () => {
    const rowPadding = px(item.padding);
    const intrusion = px(remove.right) + px(remove.width) - rowPadding;
    expect(px(name["padding-right"])).toBeGreaterThan(intrusion);
  });

  it("名称至少高到删除按钮底边，下面的读数与操作行不伸到按钮下面", () => {
    const rowPadding = px(item.padding);
    const buttonBottom = px(remove.top) + px(remove.height);
    expect(rowPadding + px(name["min-height"])).toBeGreaterThanOrEqual(buttonBottom);
  });

  it("让位只在截图行里；收藏对话框里的名称没有删除按钮，不让位", () => {
    const shared = cssRule(css, ".capture-history-name");
    expect(shared["padding-right"]).toBeUndefined();
    expect(shared["min-height"]).toBeUndefined();
  });

  it("名称与读数照常换行，不用省略号", () => {
    expect(cssRule(css, ".capture-history-name")["overflow-wrap"]).toBe("anywhere");
    expect(cssRule(css, ".capture-history-meta")["overflow-wrap"]).toBe("anywhere");
    expect(css).not.toMatch(/text-overflow:\s*ellipsis/);
  });
});
