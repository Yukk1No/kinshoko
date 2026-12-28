import { describe, expect, it } from "vitest";
import { flatCss } from "../test/flatCss";
import { cssRule } from "../ui/cssRule";
import css from "./inspector.css?raw";
import specimen from "./inspector-specimen.css?raw";
import pixiv from "../pixiv/pixiv.css?raw";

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

  it("明度尺叠在色卡下面，不占高度也不挡点击，开关时下面的标签不动", () => {
    const look = (selector: string) => cssRule(flatCss(specimen), selector);
    expect(look(".insp-ruler")).toMatchObject({
      position: "absolute",
      "pointer-events": "none",
      opacity: "0",
      background: "var(--value-scale)",
    });
    expect(look(".insp-stroke")).toMatchObject({ position: "relative", height: "48px" });
    // 圆点最大 15 px，看着时放大到 1.25 倍；标签收紧间距时离色卡 16 px，圆点不压到标签的字上。
    const [, below] = /calc\(100% \+ (\d+)px\)/.exec(look(".insp-ruler").inset)!;
    const center = Number(below) + Number.parseFloat(look(".insp-ruler").height) / 2;
    expect(center + 15 / 2).toBeLessThanOrEqual(16);
  });

  it("尺寸行只有一行、高度不变：放不下时收起内容，不折行", () => {
    for (const sheet of [specimen, pixiv]) {
      const rules = [...flatCss(sheet).matchAll(/([^{}]*\.insp-size[^{}]*)\{([^{}]*)\}/g)];
      expect(rules.length).toBeGreaterThan(0);
      for (const [, selector, body] of rules) expect(body, selector).not.toMatch(/flex-wrap|height: auto/);
    }
    expect(cssRule(flatCss(specimen), ".insp-size")).toMatchObject({ height: "var(--h-xs)" });
  });

  it("窄面板先收近似比例，再收尺寸，色值一直都在", () => {
    // 每一档收起什么，从宽到窄。
    const steps = [
      ...flatCss(specimen).matchAll(/@container insp-selection \(width < (\d+)px\) \{((?:[^{}]*\{[^{}]*\})*)/g),
    ].map(([, width, body]) => ({
      width: Number(width),
      hidden: [...body.matchAll(/([^{}]*)\{[^{}]*display: none/g)].map((m) => m[1]).filter((s) => s.includes(".insp-")),
    }));
    const first = (part: string) =>
      Math.max(...steps.filter((s) => s.hidden.some((x) => x.includes(part))).map((s) => s.width));
    expect(first(".insp-ratio")).toBeGreaterThan(first(".insp-dims"));
    expect(first(".insp-dims")).toBeGreaterThan(first(".insp-copied"));
    for (const { hidden } of steps) for (const selector of hidden) expect(selector).not.toMatch(/> b\s*$/);
  });

  it("文件名和标题与行尾按钮同高", () => {
    expect(rule(".insp-file-name, .insp-headline")).toMatchObject({ "font-size": "16px", "line-height": "24px" });
  });
});
