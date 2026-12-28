import { describe, expect, it } from "vitest";
import pixiv from "../pixiv/pixiv-viewer.css?raw";
import { cssRule } from "../ui/cssRule";
import css from "./viewer.css?raw";

describe("查看器顶行的纸", () => {
  it("顶行不用毛玻璃，纸自己裁圆角；只看画占满窗口时不留圆角", () => {
    // 有 backdrop-filter 时纸会另成一层，躲过主区的圆角裁切，在角上露出底色。
    for (const selector of [".viewer", ".viewer-bar", ".viewer-bar::after"])
      expect(cssRule(css, selector)["backdrop-filter"]).toBeUndefined();
    expect(cssRule(css, ".viewer")).toMatchObject({
      background: "var(--surface)",
      "border-radius": "var(--r)",
      overflow: "clip",
    });
    expect(cssRule(css, ".viewer[data-focus]")["border-radius"]).toBe("0");
  });

  it("顶行跟着纸的底色：日间深灰底是一块深灰，夜间仍与左右两张纸同色", () => {
    expect(cssRule(css, ".viewer-bar")["background-color"]).toBe("inherit");
    expect(cssRule(css, ".viewer[data-darkroom]").background).toBe("light-dark(var(--ground-dark), var(--surface))");
    // 舞台的底色不再铺到顶行后面。
    expect(css).not.toContain(".viewer:has(.viewer-stage[data-background");
  });

  it("文件名收起时标题区不占宽度，最窄处不把“更多”挤出去", () => {
    expect(cssRule(css, ".viewer-caption").padding).toBeUndefined();
    expect(cssRule(css, ".viewer-caption:has(.viewer-title:not(.sr-only))").padding).toBe("0 56px 0 6px");
  });

  it("停手只淡出按钮，开着的观察标记不变淡", () => {
    const idle = [...css.matchAll(/\.viewer\[data-idle\][^{]*\{[^}]*\}/g)].map(([rule]) => rule.replace(/\s+/g, " "));
    expect(idle).toEqual([
      ".viewer[data-idle] .viewer-bar .k-icon-btn, .viewer[data-idle] .viewer-tools .k-dock > * { opacity: 0; }",
      '.viewer[data-idle] .viewer-tools :is([data-dock-id="flip"], [data-dock-id="grayscale"]):has([aria-pressed="true"]) { opacity: 1; }',
    ]);
  });

  it("订阅页的查看器不另画上下边", () => {
    expect(Object.keys(cssRule(pixiv, ".pw-viewer .viewer-bar")).filter((prop) => prop.startsWith("border"))).toEqual(
      [],
    );
  });
});
