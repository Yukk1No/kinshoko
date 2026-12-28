import { describe, expect, it } from "vitest";
import { flatCss } from "../test/flatCss";
import { cssRule } from "../ui/cssRule";
import pixiv from "./pixiv.css?raw";
import css from "./pixiv-account.css?raw";

import directory from "./artist-directory.css?raw";
import artist from "./pixiv-artist.css?raw";

it("仅目录未订阅预览变淡，搜索和已订阅用原色，订阅和收进靠左", () => {
  const sheet = flatCss(directory);
  expect(cssRule(sheet, ".pw-dir-card[data-muted] .pw-dir-thumbs")).toMatchObject({
    filter: "saturate(0.35)",
    opacity: "0.62",
  });
  expect(sheet).not.toContain(".is-quiet .pw-dir-thumbs");
  expect(sheet).not.toMatch(/\.pw-dir-subscribe\s*\{[^}]*margin-left: auto/);
  expect(cssRule(sheet, ".pw-dir-foot")["justify-content"]).toBe("space-between");
  expect(cssRule(flatCss(pixiv), ".pw-mini-avatar")["font-weight"]).toBe("600");
});

it("名牌头像按卡片、列表、卷首分档，卷首有细边线", () => {
  const sheet = flatCss(artist);
  expect(cssRule(sheet, ".pw-avatar").width).toBe("36px");
  expect(cssRule(sheet, '.pw-identity[data-size="list"] .pw-avatar').width).toBe("30px");
  expect(cssRule(sheet, ".pw-artist-hero-avatar")).toMatchObject({ width: "54px", border: "1px solid var(--line)" });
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
