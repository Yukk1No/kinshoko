import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import dockCss from "../ui/ui-dock.css?raw";
import css from "./pixiv-dock.css?raw";

const px = (value: string) => Number.parseFloat(value);
/** `padding` / `margin` 简写的左右两边之和。 */
const sides = (value: string) => {
  const parts = value.split(/\s+/).map(px);
  const right = parts[1] ?? parts[0];
  const left = parts[3] ?? right;
  return left + right;
};

// jsdom 不排版，这里按样式表里的数算最窄时的宽度；真实宽度在 PR 里用无头 Chrome 量过（264 / 320 / 399 / 400 / 900）。
describe("罗盘 Dock 最窄时放得下（#958）", () => {
  const root = cssRule(css, ".pw-dock");
  const room = 264 - px(root.left) - px(root.right);

  it("紧凑时五个去处、分隔线与搜索的宽度不超过 264 px 主区减去左右留边", () => {
    const slot = px(cssRule(css, ".pw-dock[data-compact] .k-dock-item").width);
    const dock = cssRule(css, ".pw-dock[data-compact] .k-dock");
    const sep =
      px(cssRule(dockCss, ".k-dock-sep").width) + sides(cssRule(css, ".pw-dock[data-compact] .k-dock-sep").margin);
    const width = 6 * slot + 5 * px(dock.gap) + sep + sides(dock.padding);
    expect(slot).toBe(36);
    expect(width).toBeLessThanOrEqual(room);
  });

  it("里面的件不比主区宽，放不下时能收窄", () => {
    expect(cssRule(css, ".pw-dock > *")["max-width"]).toBe("100%");
    expect(cssRule(css, ".pw-dock .k-dock")["max-width"]).toBe("100%");
    expect(cssRule(css, ".pw-dock-search")["max-width"]).toBe("100%");
    expect(cssRule(css, ".pw-dock-pill")["min-width"]).toBe("0");
    expect(cssRule(css, ".pw-dock-pill-btn")).toMatchObject({ "min-width": "0", flex: "0 1 auto" });
    expect(cssRule(css, ".pw-dock-search-well").flex).toBe("1 1 80px");
  });

  it("胶囊、托盘、搜索条在正常排版里叠在 Dock 上方，根元素的高度跟着变", () => {
    expect(cssRule(css, ".pw-dock")).toMatchObject({ position: "absolute", "flex-direction": "column" });
    for (const selector of [".pw-dock-pill", ".pw-dock-tray", ".pw-dock-search", ".pw-dock-bar"])
      expect(cssRule(css, selector).position).toBeUndefined();
  });

  it("托盘最高到量出的剩余高度，名单与托盘自己都能滚动", () => {
    const tray = cssRule(css, ".pw-dock-tray");
    expect(tray["max-height"]).toBe("var(--pw-dock-room, 360px)");
    expect(tray["overflow-y"]).toBe("auto");
    expect(cssRule(css, ".pw-dock-tray-list")).toMatchObject({ "overflow-y": "auto", "min-height": "var(--h-lg)" });
  });
});
