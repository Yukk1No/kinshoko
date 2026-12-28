import { describe, expect, it } from "vitest";
import { flatCss, flatRules } from "../test/flatCss";
import css from "./card-marks.css?raw";
import mediaCard from "./media-card.css?raw";
import wall from "../wall/wall.css?raw";
import { cssRule } from "./cssRule";

// 图片四角的标记（design/ui-system/corner-marks.md）。这里锁住写定的数值与开关；
// 窄卡片、扁卡片上互不重叠由 scripts/cardMarks.layout.test.mjs 在 Chromium 里量。
const rules = flatRules(css);
const code = flatCss(css);
const markup = import.meta.glob<string>(["../wall/WallCard.tsx", "../pixiv/*.tsx", "../desktop/CaptureTile.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("材质", () => {
  it("底色取 88% 的纸面令牌，任何一处都不做背景模糊", () => {
    expect(cssRule(css, ".k-mark")).toMatchObject({
      height: "22px",
      "min-width": "22px",
      background: "var(--mark-flat)",
      "box-shadow": "var(--mark-edge)",
      color: "var(--ink)",
      "font-size": "12px",
    });
    expect(code).not.toContain("backdrop-filter");
    expect(code).not.toMatch(/--glass-|--scrim-label/);
  });

  it("只是看的标记一直平贴；能点的读卡片给的变量，指到卡片时浮起", () => {
    const raised = rules.filter((r) => /--k-mark-bg: /.test(r));
    expect(raised).toHaveLength(1);
    expect(raised[0]).toContain("--k-mark-bg: var(--k-mark-raised)");
    expect(raised[0]).toContain("--k-mark-edge: var(--mark-lift)");
    expect(cssRule(css, "button.k-mark")).toMatchObject({
      background: "var(--k-mark-bg, var(--mark-flat))",
      "box-shadow": "var(--k-mark-edge, var(--mark-edge))",
      "pointer-events": "auto",
    });
    const flat = rules.filter((rule) => /^\.k-mark(?![\w-])[^{]*\{/.test(rule));
    expect(flat.length).toBeGreaterThan(0);
    for (const rule of flat) expect(rule).not.toMatch(/--mark-(?:up|lift)|--k-mark-(?:bg|edge|raised)/);
  });

  // 夜间的投影落在深色图上看不见：浮起靠纸面变亮来分，动作条与单枚按钮同一种底、同一种悬停。
  it("浮起的底朝 --paper-2 提亮，指到按钮自己时再叠 7% 墨色", () => {
    expect(cssRule(css, ".k-marks,\n.k-media-card")).toEqual({
      "--k-mark-raised": "color-mix(in srgb, var(--paper-2) 80%, var(--mark-up))",
    });
    expect(cssRule(css, "button.k-mark:hover").background).toBe(
      "color-mix(in srgb, var(--ink) 7%, var(--k-mark-raised))",
    );
    expect(cssRule(css, '.k-mark-act:hover:not(:disabled, [aria-disabled="true"])').background).toBe("var(--hover)");
  });

  it("各处的字同一种排法：不套按大写字高裁边的 .k-label，也不另写字重", () => {
    expect(cssRule(css, ".k-mark")["font-weight"]).toBe("600");
    expect(cssRule(css, ".k-mark-text")).toEqual({ padding: "0 3px" });
    expect(cssRule(wall, ".trash-origin")).not.toHaveProperty("font-weight");
    for (const source of Object.values(markup)) expect(source).not.toMatch(/k-label k-mark-text|k-mark-text k-label/);
  });
});

describe("四角", () => {
  it("左上、右上、左下、右下各离封面边缘 8 px，层本身不接指针", () => {
    for (const [corner, x, y] of [
      ["topStart", "left", "top"],
      ["topEnd", "right", "top"],
      ["bottomStart", "left", "bottom"],
      ["bottomEnd", "right", "bottom"],
    ])
      expect(cssRule(css, `.k-media-corner.is-${corner}`)).toEqual({ [x]: "8px", [y]: "var(--k-corner-y)" });
    expect(cssRule(css, ".k-marks")).toMatchObject({ container: "k-cover / size", "pointer-events": "none" });
  });

  it("勾平时隐去且不接指针；选中的一直在，用强调色", () => {
    expect(cssRule(css, "button.k-mark.is-check")).toMatchObject({
      opacity: "var(--k-check, 0)",
      "pointer-events": "var(--k-check-hit, none)",
    });
    expect(cssRule(code, 'button.k-mark.is-check[aria-checked="true"]')).toEqual({
      background: "var(--accent)",
      // 纸面那道近白的顶光落在强调色上是一弯白月牙；这里同勾选方框（checkbox.md）。
      "box-shadow":
        "inset 0 0 0 1px color-mix(in srgb, var(--accent-strong) 45%, transparent), inset 0 1px 0 color-mix(in srgb, var(--on-solid) 24%, transparent), var(--shadow-raise)",
      color: "var(--on-accent)",
      opacity: "1",
      "pointer-events": "auto",
    });
  });

  it("选了几张时每张都给勾，动作条不出现", () => {
    expect(cssRule(css, "[data-multi] :is(.k-marks, .k-media-card)")).toEqual({
      "--k-check": "1",
      "--k-check-hit": "auto",
    });
    const shows = rules.filter((rule) => rule.includes("--k-acts: 1"));
    expect(shows).toHaveLength(2);
    // 悬停的三种写法与没有悬停的设备，每一支都排除多选。
    expect(shows.map((rule) => rule.split(":not([data-multi] *)").length - 1)).toEqual([3, 1]);
  });

  it("动作条没出现时，底板与按钮都看不见、不接指针；已收藏的心形例外", () => {
    expect(cssRule(css, ".k-mark-bar")).toMatchObject({
      height: "var(--h-sm)",
      "pointer-events": "var(--k-acts-hit, none)",
    });
    expect(cssRule(css, ".k-mark-bar::before")).toMatchObject({
      background: "var(--k-mark-raised)",
      opacity: "var(--k-acts, 0)",
    });
    expect(cssRule(css, ".k-mark-act")).toMatchObject({
      opacity: "var(--k-acts, 0)",
      "pointer-events": "var(--k-acts-hit, none)",
    });
    expect(cssRule(css, ".k-mark-act.is-on").opacity).toBe("1");
  });

  it("用不了的动作只淡图标，用共用的不可用透明度", () => {
    expect(cssRule(css, '.k-mark-act:is(:disabled, [aria-disabled="true"]) > svg').opacity).toBe(
      "var(--disabled-opacity)",
    );
  });
});

// 主区 386 px 宽时最密一档排三列，叠纸封面只有 96 到 100 px 宽；实际不重叠由 cardMarks.layout.test.mjs 量。
describe("最窄的封面", () => {
  it("长页数与“正在收”只留图标，不靠字有多窄；扁图的来源只留图标，动作条只留贴角的一枚", () => {
    expect(cssRule(css, ".k-mark.is-busy > svg")).toEqual({ display: "none" });
    expect(code).toContain(
      '@container k-cover (max-width: 109px) { .k-mark:is(.is-busy, .is-pages[data-chars="long"]) > .k-mark-text { display: none; } .k-mark:is(.is-busy, .is-pages[data-chars="long"]) > svg { display: block; } }',
    );
    expect(code).toContain(
      "@container k-cover (max-height: 63px) and (max-width: 109px) { .card-sources > .k-mark-text, .k-marks:has(.is-topStart) .k-mark-act:not(:last-child) { display: none; } }",
    );
  });
});

describe("跟着卡片走", () => {
  it("一摞拿起时标记和封面一起上移；滚动中与减弱动效时不动", () => {
    const lift = ".is-stack:is(:hover, :where(:has(+ .k-marks:hover))) + .k-marks";
    expect(cssRule(css, lift).translate).toBe("0 -3px");
    expect(cssRule(css, `[data-scrolling] ${lift}`).translate).toBe("none");
    expect(flatCss(css)).toContain(`@media (prefers-reduced-motion: reduce) { ${lift} { translate: none; } }`);
  });

  it("订阅墙指到角标时封面、纸边与接触阴影保持拿起，滚动与减弱动效时不位移", () => {
    const stack = ".k-media-card.is-stack:where(:has(+ .k-marks:hover))";
    const motion = code.split("@media (prefers-reduced-motion: no-preference) {")[1];
    for (const layer of [".k-media-card-content", ".k-media-sheet", ".k-media-contact"]) {
      const cover = layer === ".k-media-card-content";
      const hover = cssRule(flatCss(mediaCard), `.k-media-card.is-stack:hover ${cover ? "" : "> "}${layer}`);
      const marks = cssRule(motion.trim(), `${stack}:not(:where([data-scrolling] *)) > ${layer}`);
      const shadow = cover ? cssRule(code, `${stack} > ${layer}`) : {};
      expect({ ...marks, ...shadow }).toEqual(hover);
    }
  });

  it("卡片藏着或正由查看器替它飞时，标记不单独露出来", () => {
    expect(cssRule(css, ".is-arriving + .k-marks").visibility).toBe("hidden");
    expect(cssRule(css, "[data-wall-item][data-flying] + .k-marks").opacity).toBe("0");
  });
});
