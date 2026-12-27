import { describe, expect, it } from "vitest";
import { flatCss } from "../test/flatCss";
import { cssRule } from "../ui/cssRule";
import css from "./inspector.css?raw";

const rule = (selector: string) => cssRule(flatCss(css), selector);

describe("详情面板", () => {
  it("未选图的常用标签和跨图库卡片悬停时保留底色，加一圈细线", () => {
    expect(rule(".insp-chip.is-button:hover")).toMatchObject({
      background: "color-mix(in srgb, var(--tag-fill) 86%, var(--ink))",
      "box-shadow": "inset 0 0 0 1px var(--line-2)",
    });
    expect(rule(".insp-share")["border-radius"]).toBe("var(--r-group)");
    expect(rule(".insp-share:hover")).toMatchObject({
      background: "color-mix(in srgb, var(--paper-1) 64%, var(--paper-2))",
      "box-shadow": "inset 0 0 0 1px var(--pop-edge)",
    });
  });

  it("标签、图库卡片和添加标签框的底色与细线平滑过渡", () => {
    for (const selector of [".insp-chip.is-button", ".insp-share", ".inspector .k-tag-add .k-input"]) {
      expect(rule(selector).transition).toBe("background-color var(--t-fast), box-shadow var(--t) var(--ease)");
    }
  });

  it("文件名和标题与行尾按钮同高", () => {
    expect(rule(".insp-file-name, .insp-headline")).toMatchObject({ "font-size": "16px", "line-height": "24px" });
  });
});
