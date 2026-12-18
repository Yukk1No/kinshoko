import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import dockCss from "../ui/ui-dock.css?raw";
import css from "./pixiv-dock.css?raw";
import materials from "../styles/tokens-materials.css?raw";
import tokens from "../styles/tokens.css?raw";

const px = (value: string) => Number.parseFloat(value);
/** `padding` / `margin` 简写的左右两边之和。 */
const sides = (value: string) => {
  const parts = value.split(/\s+/).map(px);
  const right = parts[1] ?? parts[0];
  const left = parts[3] ?? right;
  return left + right;
};

/** tokens.css 里某个尺寸令牌的像素值，如 `var(--h)` → 32。 */
const token = (value: string) => {
  const name = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (!name) return px(value);
  const found = tokens.match(new RegExp(`${name}:\\s*(\\d+)px;`))?.[1];
  if (!found) throw new Error(`missing token ${name}`);
  return Number(found);
};

// jsdom 不排版，这里按样式表里的数算最窄时的宽度。
describe("罗盘 Dock 最窄时放得下（#958，订阅页补充件 §5.1）", () => {
  const root = cssRule(css, ".pw-dock");
  /** 640 × 480、200 % 缩放时的逻辑主区宽度。 */
  const room = 256 - px(root.left) - px(root.right);
  const dockGap = px(cssRule(dockCss, ".k-dock").gap);
  const sepWidth = px(cssRule(dockCss, ".k-dock-sep").width);

  it("巡航七格（五个去处、搜索、账号）与分隔线：宽档 321 px", () => {
    const slot = token(cssRule(dockCss, ".k-dock-item").width);
    const dock = cssRule(dockCss, ".k-dock");
    const width =
      7 * slot + 7 * dockGap + sepWidth + sides(cssRule(dockCss, ".k-dock-sep").margin) + sides(dock.padding);
    expect(slot).toBe(40);
    expect(width).toBe(321);
  });

  it("看一位画师时最前面多一格返回与一条分隔线：八格两线 376 px，在宽档最窄的 400 px 主区里放得下", () => {
    const slot = token(cssRule(dockCss, ".k-dock-item").width);
    const dock = cssRule(dockCss, ".k-dock");
    const sep = sepWidth + sides(cssRule(dockCss, ".k-dock-sep").margin);
    const width = 8 * slot + 9 * dockGap + 2 * sep + sides(dock.padding);
    expect(width).toBe(376);
    expect(width).toBeLessThanOrEqual(400 - px(root.left) - px(root.right));
  });

  it("紧凑时格收到 32 px，七格与分隔线不超过 256 px 主区减去左右留边", () => {
    const slot = token(cssRule(css, ".pw-dock[data-compact] .k-dock-item").width);
    const dock = cssRule(css, ".pw-dock[data-compact] .k-dock");
    const sep = sepWidth + sides(cssRule(css, ".pw-dock[data-compact] .k-dock-sep").margin);
    const width = 7 * slot + 7 * px(dock.gap) + sep + sides(dock.padding);
    expect(slot).toBe(32);
    expect(dock["border-radius"]).toBe("var(--r-l)");
    expect(width).toBe(239);
    expect(width).toBeLessThanOrEqual(room);
  });

  it("Dock 只贴底边居中：不按别的件左移或上抬", () => {
    expect(root.bottom).toBe("20px");
    expect(cssRule(css, ".pw-dock[data-compact]").bottom).toBe("12px");
    expect(css).not.toContain("--pw-dock-lift");
    expect(css).not.toContain("[data-pill]");
  });

  it("里面的件不比主区宽，放不下时能收窄", () => {
    expect(cssRule(css, ".pw-dock > *")["max-width"]).toBe("100%");
    expect(cssRule(css, ".pw-dock .k-dock")["max-width"]).toBe("100%");
    expect(cssRule(css, ".pw-dock-search-stack")["max-width"]).toBe("100%");
    expect(cssRule(css, ".pw-dock-search")["max-width"]).toBe("100%");
    expect(cssRule(css, ".pw-dock-search-well").flex).toBe("1 1 80px");
  });

  it("托盘、搜索条在正常排版里叠在 Dock 上方，根元素的高度跟着变", () => {
    expect(cssRule(css, ".pw-dock")).toMatchObject({ position: "absolute", "flex-direction": "column" });
    for (const selector of [".pw-dock-tray", ".pw-dock-search", ".pw-dock-bar"])
      expect(cssRule(css, selector).position).toBeUndefined();
  });

  it("托盘最高到量出的剩余高度，名单与托盘自己都能滚动", () => {
    const tray = cssRule(css, ".pw-dock-tray");
    expect(tray["max-height"]).toBe("var(--pw-dock-room, 360px)");
    // 托盘本身只做外框，里面套着滚动区（src/ui/ScrollArea.tsx）：托盘的内容与名单各在自己的视口里滚动。
    expect(tray["overflow-y"]).toBeUndefined();
    expect(cssRule(css, ".pw-dock-tray-body")["overflow-y"]).toBe("auto");
    expect(cssRule(css, ".pw-dock-tray-list-area")["min-height"]).toBe("var(--h-lg)");
    expect(cssRule(css, ".pw-dock-tray-list")["overflow-y"]).toBe("auto");
  });
});

describe("账号格（订阅页补充件 §5.3）", () => {
  it("头像宽档 22、紧凑 18，正圆，细环用 --dock-avatar-ring", () => {
    expect(cssRule(css, ".pw-dock-avatar")).toMatchObject({
      width: "22px",
      height: "22px",
      "border-radius": "var(--r-pill)",
      "box-shadow": "0 0 0 1px var(--dock-avatar-ring)",
    });
    expect(cssRule(css, ".pw-dock[data-compact] .pw-dock-avatar")).toMatchObject({ width: "18px", height: "18px" });
  });

  it("登录失效角标 14 px（紧凑 13），警告色浅底，不是红点", () => {
    expect(cssRule(css, ".pw-warn-badge")).toMatchObject({
      width: "14px",
      height: "14px",
      background: "var(--warn-soft)",
      color: "var(--warn-strong)",
    });
    expect(cssRule(css, ".pw-dock[data-compact] .pw-warn-badge")).toMatchObject({ width: "13px", height: "13px" });
  });

  it("超椭圆圆角下头像与角标仍是正圆", () => {
    const round = materials.match(/corner-shape:\s*round/);
    expect(round).not.toBeNull();
    expect(materials).toContain(".pw-dock-avatar");
    expect(materials).toContain(".pw-warn-badge");
  });
});

describe("右下角的图片大小浮岛（订阅页补充件 §5.4）", () => {
  it("展开时离右边 24、底边与 Dock 齐；圆钮离右边 16；紧凑时底边 12", () => {
    expect(cssRule(css, ".pw-density")).toMatchObject({ right: "24px", bottom: "20px", position: "absolute" });
    expect(cssRule(css, '.pw-density[data-tier="knob"]').right).toBe("16px");
    expect(cssRule(css, ".pw-density[data-compact]").bottom).toBe("12px");
  });
});
