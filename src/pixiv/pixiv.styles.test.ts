import { describe, expect, it } from "vitest";
import { flatCss } from "../test/flatCss";
import { cssRule } from "../ui/cssRule";
import pixiv from "./pixiv.css?raw";
import css from "./pixiv-account.css?raw";
import card from "./pixiv-card.css?raw";

it("搜索画师卡悬停和按下都保留实心纸面", () => {
  const sheet = flatCss(pixiv);
  const artist = cssRule(sheet, ".pw-artist");
  const hover = cssRule(sheet, ".pw-artist:hover");
  expect(artist.background).toBe("var(--canvas-card)");
  expect(artist["box-shadow"]).toBe("var(--canvas-card-lift)");
  expect(artist.transition).toContain("box-shadow var(--t-fast)");
  expect(hover.background).toBe("var(--canvas-card-hover)");
  expect(hover["box-shadow"]).toBe("var(--canvas-card-lift-hover)");
  expect(Object.values(hover)).not.toContain("var(--hover)");
  expect(cssRule(sheet, ".pw-artist:active").background).toBe("var(--paper-1)");
  expect(cssRule(sheet, ".pw-mini-avatar")["font-weight"]).toBe("600");
});

it("叠纸的两个角标跟着封面上移，保留按钮自身定位", () => {
  const first = ".pw-card.is-stack:hover + .card-count + .pw-corner";
  const lift = cssRule(card, `${first},\n${first} + .pw-corner`);
  expect(lift.translate).toBe("0 -3px");
  expect(lift.transform).toBeUndefined();
  expect(cssRule(card, ".pw-canvas > .pw-corner").transition).toContain("translate");
  expect(cssRule(card, ".pw-canvas:not([data-multi]) > .pw-corner").opacity).toBe("1");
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
