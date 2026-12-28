import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import artistCss from "./pixiv-artist.css?raw";
import css from "./pixiv.css?raw";
import directoryCss from "./artist-directory.css?raw";
import materials from "../styles/tokens-materials.css?raw";

// 订阅页的画布外框（订阅页补充件 §4）：jsdom 不排版，这里守住样式表里的几何。
/** 左岛与角岛共用的那条规则。 */
const islands = () => cssRule(css, ".pw-top-left,\n.pw-corner-island");

describe("订阅页画布外框", () => {
  it("顶行 56 px 与主窗口页面的顶栏同高，底边按 Dock 留白；墙、名录与搜索结果都用这两个值", () => {
    expect(cssRule(css, ".pw-page")).toMatchObject({
      "--pw-top": "var(--page-topbar-h)",
      "--pw-bottom": "88px",
      background: "var(--wall)",
    });
    expect(cssRule(css, ".pw-wall")).toMatchObject({
      "padding-top": "var(--pw-top)",
      "padding-bottom": "var(--pw-bottom)",
    });
    expect(cssRule(directoryCss, ".pw-dir-index").padding).toBe("var(--pw-top) 16px var(--pw-bottom)");
    expect(cssRule(css, ".pw-results").padding).toBe("var(--pw-top) 0 var(--pw-bottom)");
    expect(css).not.toMatch(/\b(?:56|124)px 0/);
  });

  it("主区窄于 400 px 时底边留白跟着紧凑 Dock 收到 64", () => {
    expect(css).toMatch(/@container \(max-width: 399px\) \{\s*\.pw-page \{\s*--pw-bottom: 64px;/);
  });

  it("拖窗带 48 px，在岛下面", () => {
    const band = cssRule(css, ".pw-dragband");
    expect(band.height).toBe("48px");
    expect(Number(band["z-index"])).toBeLessThan(Number(islands()["z-index"]));
  });

  it("640 px 放大到 200% 时，双岛保留四个窗口按钮和一个完整的左岛按钮", () => {
    const tight = directoryCss.split("@container (width < 281px) {")[1] ?? "";
    const corner = ".pw-top-left + .pw-corner-island";
    expect(cssRule(tight, corner)).toMatchObject({ gap: "0", "padding-inline": "0" });
    expect(cssRule(tight, `${corner} .k-win-div`).display).toBe("none");
    expect(cssRule(tight, `${corner} .k-win-ctrls`).gap).toBe("0");
    expect(cssRule(directoryCss, ".pw-dir-top > .pw-dir-all")["max-width"]).toBe("100%");
  });

  it("防撞雾带取中性的墙色，停在顶上时完全透明，滚进顶行才淡入", () => {
    const scrim = cssRule(css, ".pw-topscrim");
    expect(scrim.opacity).toBe("0");
    expect(scrim.background).toContain("var(--wall)");
    expect(scrim.background).not.toContain("--sheet-main");
    expect(cssRule(css, ".pw-page[data-scrolled] .pw-topscrim").opacity).toBe("1");
  });

  it("12 px 同心玻璃岛：高 40、内边距 4、外圆角 --r，里面 32 px 的件取 --r-s，投影比弹出层轻", () => {
    expect(cssRule(css, ".pw-top-island")).toMatchObject({
      height: "var(--h-lg)",
      padding: "4px",
      "border-radius": "var(--r)",
      "box-shadow": "var(--island-lift)",
    });
    expect(cssRule(css, ".pw-top-btn")).toMatchObject({ height: "var(--h)", "border-radius": "var(--r-s)" });
    expect(cssRule(css, ".pw-top-island .k-seg-item")).toMatchObject({
      height: "var(--h)",
      "border-radius": "var(--r-s)",
    });
    // 画师名录的分段多包了一层 .pw-dir-top，画师页滚出后的分段在 Fold 的那一行里，同一条规则也管它们。
    expect(
      cssRule(
        css,
        ".pw-top-island > .k-seg,\n.pw-top-island > .pw-dir-top > .k-seg,\n.pw-top-island .pw-top-fold-row > .k-seg",
      ),
    ).toMatchObject({
      background: "transparent",
      padding: "0",
    });
    expect(cssRule(css, ".pw-top-island .k-seg-thumb").background).toBe("var(--seg-thumb-in-glass)");
  });

  it("画师页随名片展开、收起的一段：收到 0 宽不留间距，动着时保持原宽并裁切，停下后照常收窄", () => {
    // 抵掉的正是岛与按钮里 4 px 的间距，挪进里面那一行。
    expect(cssRule(css, ".pw-top-island").gap).toBe("4px");
    expect(cssRule(css, ".pw-top-btn").gap).toBe("4px");
    expect(cssRule(css, ".pw-top-fold")).toMatchObject({ "margin-left": "-4px", "min-width": "0" });
    expect(cssRule(css, ".pw-top-fold-row")).toMatchObject({ gap: "4px", "padding-left": "4px", "min-width": "0" });
    expect(cssRule(css, ".pw-top-fold[data-moving]")["overflow-x"]).toBe("clip");
    expect(cssRule(css, ".pw-top-fold[data-moving] > .pw-top-fold-row").flex).toBe("none");
  });

  it("左岛从 16 起与下面的左沿齐，离角岛至少 8；很窄时退到 8；角岛贴右上 8", () => {
    expect(cssRule(css, ".pw-top-left")).toMatchObject({
      left: "16px",
      "max-width": "calc(100% - var(--pw-corner-w, 0px) - 24px)",
    });
    expect(css).toMatch(/@container \(max-width: 359px\) \{\s*\.pw-top-left \{\s*left: 8px;/);
    expect(css).toMatch(/\}\s*\.pw-corner-island \{\s*right: 8px;/);
    expect(islands().top).toBe("8px");
  });

  it("查看器开着时两个岛淡出并藏起", () => {
    expect(cssRule(css, ".pw-top-left[data-away],\n.pw-corner-island[data-away]")).toMatchObject({
      opacity: "0",
      visibility: "hidden",
      "pointer-events": "none",
    });
  });
});

describe("单画师页卷首名片（订阅页补充件 §2.4）", () => {
  it("从顶行下沿起，不另加上外边距；画布卡片底与 --hero-lift，宽档最小 80", () => {
    const hero = cssRule(artistCss, ".pw-artist-hero");
    expect(hero).toMatchObject({
      margin: "0 16px 12px",
      padding: "10px 16px",
      background: "var(--canvas-card)",
      "box-shadow": "var(--hero-lift)",
      "border-radius": "var(--r)",
    });
    expect(cssRule(artistCss, ".pw-artist-hero-avatar").height).toBe("54px");
    expect(artistCss).not.toMatch(/--sheet-(?:lift|top)/);
    expect(materials).toMatch(/--hero-lift:\s*var\(--canvas-card-lift\);/);
  });

  it("主区窄于 360 px 时左右与下面收到 8", () => {
    expect(artistCss).toMatch(/@container \(max-width: 359px\) \{\s*\.pw-artist-hero \{\s*margin: 0 8px 8px;/);
  });
});

describe("统一画师目录的多选描边", () => {
  it("悬停与聚焦只换底色和基础投影变量，选中描边始终叠在最外层", () => {
    expect(cssRule(directoryCss, ".pw-dir-card.is-subscribed")).toMatchObject({
      "--pw-dir-lift": "var(--canvas-card-lift)",
      "box-shadow": "var(--pw-dir-lift)",
    });
    expect(
      cssRule(directoryCss, ".pw-dir-card.is-subscribed:hover,\n.pw-dir-card.is-subscribed:focus-within"),
    ).toMatchObject({
      "--pw-dir-lift": "var(--canvas-card-lift-hover)",
    });
    expect(
      cssRule(directoryCss, ".pw-dir-card.is-subscribed:hover,\n.pw-dir-card.is-subscribed:focus-within")["box-shadow"],
    ).toBeUndefined();
    expect(cssRule(directoryCss, ".pw-dir-card[data-selected]")["box-shadow"].replace(/\s+/g, " ")).toBe(
      "var(--pw-dir-lift), var(--selection-ring)",
    );
  });
});
