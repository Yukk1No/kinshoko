import { describe, expect, it } from "vitest";
import { flatCss } from "../test/flatCss";
import { cssRule } from "../ui/cssRule";
import pixiv from "./pixiv.css?raw";
import css from "./pixiv-account.css?raw";

import directory from "./artist-directory.css?raw";
import artist from "./pixiv-artist.css?raw";
import index from "./ArtistIndex.tsx?raw";

it("画一律用原色：订没订阅只看有没有垫纸", () => {
  const sheet = flatCss(directory);
  expect(sheet).not.toMatch(/filter:|saturate\(|grayscale\(/);
  expect(cssRule(sheet, ".pw-dir-card").background).toBe("transparent");
  expect(cssRule(sheet, ".pw-dir-card.is-subscribed").background).toBe("var(--canvas-card)");
  expect(cssRule(sheet, ".pw-dir-card.is-quiet").background).toBeUndefined();
  expect(cssRule(flatCss(pixiv), ".pw-mini-avatar")["font-weight"]).toBe("600");
});

it("悬停、焦点只换 --pw-dir-lift，不直接写投影：不然会盖掉多选的描边", () => {
  const sheet = flatCss(directory);
  const states = [...sheet.matchAll(/([^{}]*\.pw-dir-card[^{}]*:(?:hover|focus-within)[^{}]*)\{([^}]*)\}/g)];
  expect(states.length).toBeGreaterThan(0);
  for (const [, selector, body] of states) expect(body, selector).not.toContain("box-shadow");
  for (const kind of ["is-subscribed", "is-quiet"])
    expect(cssRule(sheet, `.pw-dir-card.${kind}`)["box-shadow"], kind).toBe("var(--pw-dir-lift)");
  expect(cssRule(sheet, ".pw-dir-card[data-selected]")["box-shadow"]).toBe("var(--pw-dir-lift), var(--selection-ring)");
});

it("名牌头像按卡片、列表、卷首分档，卷首有细边线", () => {
  const sheet = flatCss(artist);
  expect(cssRule(sheet, ".pw-avatar")).toMatchObject({ width: "36px", height: "36px", "font-size": "13px" });
  expect(cssRule(sheet, '.pw-identity[data-size="list"] .pw-avatar')).toEqual({ width: "30px", height: "30px" });
  expect(cssRule(sheet, ".pw-artist-hero-avatar")).toMatchObject({
    width: "54px",
    border: "1px solid var(--line)",
    "font-size": "16px",
  });
});

it("虚拟列表算的卡高、列距与样式里的对得上", () => {
  const sheet = flatCss(directory);
  const grid = cssRule(sheet, '.pw-dir-card[data-mode="grid"]');
  const px = (value: string) => Number(/(\d+)px/.exec(value)![1]);
  const constant = (name: string) => Number(new RegExp(`${name} = (\\d+)`).exec(index)?.[1]);
  const caption = px(grid["grid-template"]);
  expect(caption, "名牌行与头像等高").toBe(px(cssRule(flatCss(artist), ".pw-avatar").height));
  expect(caption, "名字一行、近况一行").toBe(
    px(cssRule(sheet, ".pw-dir-name")["line-height"]) + px(cssRule(sheet, ".pw-dir-meta").height),
  );
  expect(constant("GRID_PAD")).toBe(px(grid.padding));
  expect(constant("GRID_CAPTION")).toBe(px(grid.gap) + caption + px(grid.padding));
  expect(constant("GRID_GAP")).toBe(px(cssRule(sheet, ".pw-dir-row").gap));
  expect(cssRule(flatCss(pixiv), ".pw-artists").gap, "搜索结果与目录同一档间距").toBe(
    cssRule(sheet, ".pw-dir-row").gap,
  );
});

describe("屏风", () => {
  const sheet = flatCss(directory);
  const works = '.pw-dir-card[data-mode="grid"] .pw-dir-works';
  const widths = (selector: string) =>
    cssRule(sheet, selector)
      ["grid-template-columns"].split(" ")
      .map((v) => (v === "var(--pw-wide)" ? wide : Number.parseFloat(v)));
  const wide = Number.parseFloat(cssRule(sheet, works)["--pw-wide"]);

  it.each([
    [2, 2],
    [3, 2],
    [3, 3],
  ])("%i 扇里指到第 %i 扇：摊开后仍盖住它收起时的位置，指针不动就不会来回跳", (count, nth) => {
    const rest = widths(count === 2 ? `${works}[data-count="2"]` : `${works}:is([data-count="0"], [data-count="3"])`);
    const open = widths(`${works}[data-count="${count}"]:has(> :nth-child(${nth}):hover)`);
    const edges = (columns: number[]) => {
      const start = columns.slice(0, nth - 1).reduce((sum, v) => sum + v, 0);
      return [start, start + columns[nth - 1]];
    };
    expect(open.reduce((a, b) => a + b)).toBeCloseTo(rest.reduce((a, b) => a + b));
    expect(edges(open)[0]).toBeLessThanOrEqual(edges(rest)[0]);
    expect(edges(open)[1]).toBeGreaterThanOrEqual(edges(rest)[1]);
  });
});

describe("账号面板里的下拉", () => {
  const compact = flatCss(css);

  it("平时没有框，悬停只换浅底，不再临时画出字段的内框", () => {
    expect(cssRule(compact, ".pw-account-item.is-control .k-select")).toMatchObject({
      background: "transparent",
      "box-shadow": "none",
    });
    expect(cssRule(compact, ".pw-account-item.is-control .k-select:hover:not([data-popup-open])")).toEqual({
      background: "var(--hover)",
      color: "var(--ink)",
    });
    expect(compact).not.toMatch(/--(?:well-inset|field-line|paper-field)/);
  });
});
