import { describe, expect, it } from "vitest";
import { cssRule } from "./cssRule";
import css from "./paper-controls.css?raw";
import settings from "../settings/settings.css?raw";

// 原因与重试的两档（design/ui-system/components.md「原因与重试」）。jsdom 不排版，这里只核对写定的数值与开关。
describe("原因与重试：横条", () => {
  const reason = cssRule(css, ".k-retry.is-inline > .k-retry-reason");

  it("原因最多两行，能缩到比容器窄；放不下时按钮整个折到下一行，从左边起", () => {
    expect(cssRule(css, ".k-retry.is-inline")).toEqual({
      "flex-wrap": "wrap",
      "align-items": "center",
      gap: "6px 12px",
    });
    expect(reason).toMatchObject({ flex: "1 1 144px", "min-width": "0", "-webkit-line-clamp": "2" });
    expect(cssRule(css, ".k-retry > .k-btn")).toEqual({ flex: "none", "max-width": "100%" });
    // 原因上面那一行总是独占一行。
    expect(cssRule(css, ".k-retry-lead").flex).toBe("1 0 100%");
  });

  it("键盘走到按钮上时原因展开写全", () => {
    expect(cssRule(css, ".k-retry.is-inline:has(:focus-visible) > .k-retry-reason")).toEqual({
      "-webkit-line-clamp": "none",
    });
  });
});

describe("原因与重试：整块", () => {
  it("占满所在区域并居中；原因最宽 360 px，区域窄时跟着收，不截断", () => {
    expect(cssRule(css, ".k-retry.is-block")).toMatchObject({
      flex: "1",
      "flex-direction": "column",
      "align-items": "center",
      "justify-content": "center",
      "text-align": "center",
    });
    const reason = cssRule(css, ".k-retry.is-block > .k-retry-reason");
    expect(reason.width).toBe("min(360px, 100%)");
    expect(reason["-webkit-line-clamp"]).toBeUndefined();
  });

  it("没有底、描边和投影，也不另写字形", () => {
    const own = css.slice(css.indexOf("/* ---- 原因与重试")).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(own).toContain(".k-retry");
    expect(own).not.toMatch(/(?:background|border|box-shadow|color|font-size|font-weight)\s*:/);
  });

  it("640 px 的窗口里，设置右栏留给原因的宽度仍不少于 280 px", () => {
    // 640 − 48（窗边）− 192（导栏）− 3 × 8（纸边）= 376；再减读取页与整块自己的左右内边距。
    const side = (value: string) => Number(/(\d+)px$/.exec(value)?.[1]);
    const region = side(cssRule(settings, ".k-set-loading").padding);
    const own = side(cssRule(css, ".k-retry.is-block").padding);
    expect(376 - 2 * region - 2 * own).toBeGreaterThanOrEqual(280);
  });
});
