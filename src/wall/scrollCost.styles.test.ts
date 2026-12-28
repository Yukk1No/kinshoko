import { describe, expect, it } from "vitest";
import { appCss } from "../test/appCss";
import { cssRule } from "../ui/cssRule";
import stacks from "./wall.css?raw";

// 图片墙滚动的开销由这几条声明决定，实测见 PR 说明：窗口最大化、一屏二十多摞时，
// 少了任何一条，滚动都会从每帧 6 ms 退回到十几、二十毫秒。
describe("图片墙滚动时不整面重画", () => {
  it("滚动容器不用 scrollbar-gutter 留滚动条的位置：有它就没有单独的合成层", () => {
    expect(appCss).not.toMatch(/\.wall\s*\{[^}]*scrollbar-gutter/);
    // 滚动条由滚动区（src/ui/ScrollArea.tsx）画，不占宽度，也就不用 overflow-y: scroll 一直留着它的位置。
    expect(cssRule(appCss, ".wall")["overflow-y"]).toBe("auto");
  });

  it("只在滚动和拿起叠纸时提示合成器", () => {
    expect(cssRule(stacks, ".card.is-stack > .stack-sheet")["will-change"]).toBeUndefined();
    expect(cssRule(stacks, ".wall[data-scrolling] .card.is-stack > .stack-sheet")["will-change"]).toBe("transform");
  });

  it("缩略图到达后占位图用 visibility 隐去，不起 opacity 过渡", () => {
    const placeholder = cssRule(appCss, ".card img[data-loaded] + .card-placeholder");
    expect(placeholder.visibility).toBe("hidden");
    expect(placeholder.transition).toBe("visibility 0s linear 160ms");
    expect(placeholder.opacity).toBeUndefined();
  });
});
