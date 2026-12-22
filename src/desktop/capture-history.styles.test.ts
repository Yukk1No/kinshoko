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

  it("纸宽 196 px 以下：画幅收到 2.4、最高 196 px，左边距 8 px，右边仍让出滑块的 16 px", () => {
    expect(narrow.length).toBeLessThan(css.length);
    const tile = cssRule(narrow, ".capture-tile");
    expect(tile["aspect-ratio"]).toBe("clamp(0.85, var(--capture-ratio), 2.4)");
    expect(px(tile["max-height"])).toBe(196);
    expect(cssRule(narrow, ".capture-gallery")["padding-inline"]).toBe("8px 16px");
  });

  it("比 0.85 还瘦的图从顶上裁，其余居中铺满", () => {
    expect(cssRule(css, ".capture-tile-img")["object-fit"]).toBe("cover");
    expect(cssRule(css, '.capture-tile[data-crop="tall"] .capture-tile-img')["object-position"]).toBe("top center");
  });

  it("画廊左边 10 px 与标题行对齐，右边 16 px 让出滑块的命中区；卡距 10 px", () => {
    expect(cssRule(css, ".capture-gallery").padding).toBe("4px 16px 16px 10px");
    expect(px(cssRule(css, ".capture-day").gap)).toBe(10);
  });

  it("“今天”与下面卡片同一左边缘：分段头自己不加左右内边距", () => {
    const head = cssRule(css, ".capture-day-head");
    expect(Object.keys(head).filter((name) => /^(?:padding|margin-(?:left|inline)|text-indent)/.test(name))).toEqual(
      [],
    );
    expect(head["margin-bottom"]).toBe("-4px");
  });
});

describe("截图侧栏：空态（#151 方案 A2，位置甲）", () => {
  const hover = ".capture-empty:has(.capture-empty-btn:is(:hover, :focus-visible))";

  it("占满纸面余下的高度，内容居中；上下空隙 1:2，负外边距抵掉 gap", () => {
    expect(cssRule(css, ".capture-empty")).toEqual({
      flex: "1",
      "min-height": "0",
      display: "flex",
      "flex-direction": "column",
      "align-items": "center",
      gap: "16px",
      padding: "16px",
      "text-align": "center",
    });
    expect(cssRule(css, ".capture-empty::before,\n.capture-empty::after")).toEqual({ content: '""', flex: "1 1 0" });
    expect(cssRule(css, ".capture-empty::before")).toEqual({ "margin-bottom": "-16px" });
    // 共用那条规则的第二行也以 .capture-empty::after 开头，从下面单写的那条起找。
    const own = css.slice(css.indexOf(".capture-empty::before {"));
    expect(cssRule(own, ".capture-empty::after")).toEqual({ "flex-grow": "2", "margin-top": "-16px" });
  });

  it("第一次就读不出来：不居中，原因与重试贴在纸顶左对齐，边距同画廊", () => {
    expect(cssRule(css, ".capture-empty.is-error")).toEqual({
      flex: "none",
      "align-items": "flex-start",
      gap: "8px",
      padding: "4px 10px 16px",
      "text-align": "left",
    });
    expect(cssRule(css, ".capture-empty.is-error::before,\n.capture-empty.is-error::after")).toEqual({
      content: "none",
    });
    expect(cssRule(narrow, ".capture-empty.is-error")).toEqual({ padding: "4px 8px 16px" });
  });

  it("纸宽 196 px 以下：间距 14 px、边距 12 px，图 148 收到 132 px，按钮占满宽", () => {
    expect(cssRule(narrow, ".capture-empty")).toEqual({ gap: "14px", padding: "12px" });
    expect(cssRule(narrow, ".capture-empty::before")).toEqual({ "margin-bottom": "-14px" });
    expect(cssRule(narrow, ".capture-empty::after")).toEqual({ "margin-top": "-14px" });
    expect(cssRule(css, ".capture-empty-art").width).toBe("148px");
    expect(cssRule(narrow, ".capture-empty-art")).toEqual({ width: "132px" });
    expect(cssRule(narrow, ".capture-empty-btn")).toEqual({ width: "100%", "min-width": "0" });
  });

  it("快捷键一行不撑出窄栏：改长的快捷键在键帽之间折行", () => {
    expect(cssRule(css, ".capture-empty-shortcut")).toMatchObject({ "flex-wrap": "wrap", "max-width": "100%" });
    expect(cssRule(css, ".capture-empty-shortcut .k-keys")).toEqual({
      "flex-wrap": "wrap",
      "justify-content": "center",
      "min-width": "0",
    });
  });

  it("画卷只用颜色令牌；说明文字用共用的 .k-description，不另写字形", () => {
    const empty = css.slice(css.indexOf("/* ---- 空态"), css.indexOf("/* ---- 多选")).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(empty.length).toBeGreaterThan(0);
    expect(empty).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(empty).not.toMatch(/\.k-empty|capture-history-empty|--sheet-(?:lift|top)/);
    expect(cssRule(css, ".capture-empty-desc")).toEqual({ "text-align": "center", "text-wrap": "balance" });
    expect(cssRule(css, ".capture-empty-art .a2-veil")).toMatchObject({ fill: "var(--surface)", opacity: "0.56" });
    expect(cssRule(css, ".capture-empty-art .a2-crop")).toMatchObject({
      stroke: "var(--ink-3)",
      "stroke-dasharray": "4 3",
    });
  });

  it("悬停或聚焦“框选屏幕”时框外再退一点，选区与手柄亮起强调色；减弱动效时不过渡", () => {
    expect(cssRule(css, `${hover} .a2-veil`)).toEqual({ opacity: "0.68" });
    expect(cssRule(css, `${hover} .a2-crop`).stroke).toBe("var(--accent)");
    expect(cssRule(css, `${hover} .a2-handles`).fill).toBe("var(--accent-strong)");
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {\n  .capture-empty-art"));
    expect(cssRule(reduced, ".capture-empty-art :is(.a2-veil, .a2-crop, .a2-handles)")).toEqual({
      transition: "none",
    });
  });
});

describe("截图侧栏：卡上的小控件", () => {
  it("多选圈、删除钮、状态胶囊与底条只写一份材质：玻璃底、模糊、细边与投影", () => {
    expect(
      cssRule(css, ":is(.capture-tile-check, .capture-tile-remove, .capture-tile-status, .capture-tile-bar)"),
    ).toEqual({
      "border-radius": "var(--r-pill)",
      background: "var(--glass-bg)",
      "backdrop-filter": "var(--glass-blur)",
      "box-shadow": "var(--island-lift)",
    });
    for (const selector of [
      ".capture-tile-check",
      ".capture-tile-remove",
      ".capture-tile-status",
      ".capture-tile-bar",
    ]) {
      const own = cssRule(css, selector);
      for (const key of ["background", "backdrop-filter", "box-shadow"]) expect(own[key], selector).toBeUndefined();
    }
  });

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
  it("参考组面板只做外框，自己不滚：名单与读不出来的原因都在里面的滚动区里", () => {
    expect(cssRule(css, ".reference-groups")).toEqual({
      display: "flex",
      "flex-direction": "column",
      "min-width": "0",
      overflow: "hidden",
      color: "var(--ink)",
    });
  });

  it("旧的行式列表与收藏面板规则已经去掉", () => {
    expect(css).not.toMatch(/\.capture-save-|\.capture-history-(item|meta|name|delete)\b/);
    expect(css).not.toMatch(/text-overflow:\s*ellipsis/);
  });
});
