import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import css from "./capture-history.css?raw";

// 截图侧栏的单列轻画廊（#149）。jsdom 不做布局，这里只核对样式表里写定的数值与开关；
// 真正的像素检查（卡宽、角钮与底条的间隔、选中环之间的纸）在 scripts/captureHistory.layout.test.mjs（Chromium）。
const narrow = css.slice(css.indexOf("@container capture-pane (max-width: 196px)"));
const px = (value: string | undefined) => {
  const match = value?.match(/^(-?\d+(?:\.\d+)?)px$/);
  if (!match) throw new Error(`expected a px value, got ${value}`);
  return Number(match[1]);
};

describe("截图侧栏：单列画幅", () => {
  it("画幅取截图的宽高比，夹在 0.85 到 2.8，高 76 到 232 px", () => {
    const tile = cssRule(css, ".capture-tile");
    expect(tile["aspect-ratio"]).toBe("clamp(0.85, var(--capture-ratio), 2.8)");
    expect(px(tile["min-height"])).toBe(76);
    expect(px(tile["max-height"])).toBe(232);
  });

  it("最扁的卡上，角上的删除钮与底条之间至少隔 8 px", () => {
    // 8（上边距）+ 24（删除钮）+ 8（间隔）+ 28（底条）+ 8（下边距）
    expect(px(cssRule(css, ".capture-tile")["min-height"])).toBeGreaterThanOrEqual(8 + 24 + 8 + 28 + 8);
  });

  it("纸宽 196 px 以下：画幅收到 2.4、最高 196 px，边距 8 px", () => {
    expect(narrow.length).toBeLessThan(css.length);
    const tile = cssRule(narrow, ".capture-tile");
    expect(tile["aspect-ratio"]).toBe("clamp(0.85, var(--capture-ratio), 2.4)");
    expect(px(tile["max-height"])).toBe(196);
    expect(px(cssRule(narrow, ".capture-gallery,\n  .capture-empty")["padding-inline"])).toBe(8);
  });

  it("比 0.85 还瘦的图从顶上裁，其余居中铺满", () => {
    expect(cssRule(css, ".capture-tile-img")["object-fit"]).toBe("cover");
    expect(cssRule(css, '.capture-tile[data-crop="tall"] .capture-tile-img')["object-position"]).toBe("top center");
  });

  it("画廊与空态左右 10 px，与标题行对齐；卡距 10 px", () => {
    expect(cssRule(css, ".capture-gallery,\n.capture-empty").padding).toBe("4px 10px 16px");
    expect(px(cssRule(css, ".capture-day").gap)).toBe(10);
  });
});

describe("截图侧栏：卡上的小控件", () => {
  it("多选圈与删除钮平时隐去，悬停或焦点在卡里时出现；多选时圈一直在", () => {
    expect(cssRule(css, ".capture-tile-check").opacity).toBe("0");
    expect(cssRule(css, ".capture-tile-remove").opacity).toBe("0");
    expect(
      cssRule(
        css,
        ".capture-tile:is(:hover, :focus-within) .capture-tile-check,\n.capture-gallery[data-multi] .capture-tile-check",
      ).opacity,
    ).toBe("1");
    expect(cssRule(css, ".capture-tile:is(:hover, :focus-within) .capture-tile-remove").opacity).toBe("1");
  });

  it("底条只在没有多选时随悬停出现，多选时删除钮也让开", () => {
    const bar = cssRule(css, ".capture-tile-bar");
    expect(bar.opacity).toBe("0");
    expect(bar["pointer-events"]).toBe("none");
    const shown = cssRule(
      css,
      ".capture-gallery:not([data-multi]) .capture-tile:is(:hover, :focus-within) .capture-tile-bar",
    );
    expect(shown.opacity).toBe("1");
    expect(shown["pointer-events"]).toBe("auto");
    expect(cssRule(css, ".capture-gallery[data-multi] .capture-tile-remove").visibility).toBe("hidden");
  });

  it("用不了的按钮是 aria-disabled（留着说明为什么），用共用的不可用透明度", () => {
    expect(cssRule(css, '.capture-tile-bar-btn[aria-disabled="true"]').opacity).toBe("var(--disabled-opacity)");
  });

  it("多选 Dock 贴在纸底，压在卡片之上", () => {
    const dock = cssRule(css, ".capture-dock");
    expect(dock.position).toBe("sticky");
    expect(dock["z-index"]).toBe("6");
  });
});

describe("截图侧栏：旧规则", () => {
  it("参考组面板的滚动区原样保留（scripts/deskCard.layout.test.mjs 用它量参考组卡片）", () => {
    expect(cssRule(css, ".reference-groups")).toEqual({
      display: "flex",
      "flex-direction": "column",
      gap: "10px",
      "min-width": "0",
      padding: "4px 10px 16px",
      "overflow-y": "auto",
      color: "var(--ink)",
    });
  });

  it("旧的行式列表与收藏面板规则已经去掉", () => {
    expect(css).not.toMatch(/\.capture-save-|\.capture-history-(item|meta|name|delete)\b/);
    expect(css).not.toMatch(/text-overflow:\s*ellipsis/);
  });
});
