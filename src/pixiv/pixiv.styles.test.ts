import { describe, expect, it } from "vitest";
import { flatCss } from "../test/flatCss";
import { cssRule } from "../ui/cssRule";
import pixiv from "./pixiv.css?raw";
import css from "./pixiv-account.css?raw";

import directory from "./artist-directory.css?raw";
import artist from "./pixiv-artist.css?raw";
import index from "./ArtistIndex.tsx?raw";

it("仅目录未订阅预览变淡，搜索和已订阅用原色", () => {
  const sheet = flatCss(directory);
  expect(cssRule(sheet, ".pw-dir-card[data-muted] .pw-dir-thumbs")).toMatchObject({
    filter: "saturate(0.35)",
    opacity: "0.62",
  });
  expect(sheet).not.toContain(".is-quiet .pw-dir-thumbs");
  expect(cssRule(flatCss(pixiv), ".pw-mini-avatar")["font-weight"]).toBe("600");
});

it("名牌头像按卡片、列表、卷首分档，卷首有细边线", () => {
  const sheet = flatCss(artist);
  expect(cssRule(sheet, ".pw-avatar")).toMatchObject({ width: "50px", height: "50px", "font-size": "16px" });
  expect(cssRule(sheet, '.pw-identity[data-size="list"] .pw-avatar')).toEqual({
    width: "30px",
    height: "30px",
    "font-size": "13px",
  });
  expect(cssRule(sheet, ".pw-artist-hero-avatar")).toMatchObject({ width: "54px", border: "1px solid var(--line)" });
});

describe("卡片头像压住作品左下角", () => {
  const card = '.pw-identity[data-size="card"] .pw-avatar';
  const avatar = flatCss(artist).includes(card) ? cssRule(flatCss(artist), card) : {};
  const sheet = flatCss(directory);
  const grid = cssRule(sheet, '.pw-dir-card[data-mode="grid"]');

  it("只压住一角（14–18 px），排在淡化的作品上面，压住的地方仍能点开作品", () => {
    const overlap = -Number.parseFloat(avatar["margin-top"]) - Number.parseFloat(grid.gap);
    expect(overlap).toBeGreaterThanOrEqual(14);
    expect(overlap).toBeLessThanOrEqual(18);
    expect(grid["align-content"], "多出的高不能撑进作品那一行").toBe("start");
    expect(avatar).toMatchObject({ position: "relative", "pointer-events": "none" });
  });

  it("描边环、首字底下的纸面与卡片底色是同一个变量，过渡也一样快", () => {
    expect(avatar["box-shadow"]).toBe("0 0 0 3px var(--pw-dir-paper)");
    expect(avatar.background).toBe("linear-gradient(var(--pw-avatar-tone) 0 0) var(--pw-dir-paper)");
    expect(cssRule(sheet, ".pw-dir-card").background).toBe("var(--pw-dir-paper)");
    for (const css of [avatar.transition, cssRule(sheet, ".pw-dir-card").transition])
      expect(css).toMatch(/background(?:-color)? var\(--t\) var\(--ease\)/);
    expect(avatar.transition).toContain("box-shadow var(--t) var(--ease)");
    // 状态规则直接改 background 的话，描边环会留在旧颜色上。
    const states = [...sheet.matchAll(/(\.pw-dir-card\.is-(?:subscribed|quiet)[^{}]*)\{([^}]*)\}/g)];
    const papers = states.flatMap(([, , body]) => body.match(/--pw-dir-paper: var\(--canvas-card[\w-]*\)/g) ?? []);
    expect(papers).toHaveLength(4);
    for (const [, selector, body] of states) expect(body, selector).not.toMatch(/(?:^|[;\s])background/);
  });

  it("虚拟列表算的卡高与样式里的行高、行距、内边距对得上", () => {
    const px = (value: string) => value.match(/\d+(?=px)/g)!.map(Number);
    const rows = px(grid["grid-template-rows"]);
    const compact = px(cssRule(sheet, ".pw-dir-card[data-compact]")["grid-template-rows"]);
    const beside = px(cssRule(sheet, '.pw-dir-card[data-foot="beside"]')["grid-template-rows"]);
    const gap = px(grid.gap)[0];
    const height = (of: number[]) => 2 * px(grid.padding)[0] + of.reduce((sum, row) => sum + row + gap, 0);
    const line = px(cssRule(sheet, '.pw-dir-card[data-mode="grid"] .pw-dir-meta')["line-height"])[0];
    expect(rows[1], "宽卡的近况放得进一行").toBeGreaterThanOrEqual(line);
    expect(compact[1], "窄卡的近况能折两行").toBeGreaterThanOrEqual(2 * line);
    expect(beside[1], "和按钮同一行的近况能折两行").toBeGreaterThanOrEqual(2 * line);
    expect(Number(/GRID_CHROME = (\d+)/.exec(index)?.[1])).toBe(height(rows));
    expect(Number(/GRID_CHROME_COMPACT = (\d+)/.exec(index)?.[1])).toBe(height(compact));
    expect(height(beside), "未订阅的卡不能比同一排已订阅的高").toBeLessThanOrEqual(height(rows));
  });
});

describe("卡片上的操作跟着文字走，不单独占一整行", () => {
  const sheet = flatCss(directory);

  it("宽卡：订阅和关注在近况那一行的右端，收进在近况下面、与近况左边对齐", () => {
    expect(cssRule(sheet, '.pw-dir-card[data-foot="beside"] .pw-dir-meta')["grid-area"]).toBe("3 / 2");
    expect(cssRule(sheet, '.pw-dir-card[data-foot="beside"] .pw-dir-foot')["grid-area"]).toBe("3 / 3");
    // 让出头像那一列（50 + 10）；图库名太长时它先缩，名字最后才截短。
    expect(cssRule(sheet, '.pw-dir-card[data-foot="below"]:not([data-compact]) .pw-dir-foot::before').flex).toBe(
      "0 1 60px",
    );
    expect(cssRule(sheet, ".pw-dir-foot .pw-library-chip.is-quiet").flex).toBe("none");
  });

  it("窄卡：操作另起一行，订阅铺满整行", () => {
    expect(cssRule(sheet, ".pw-dir-card[data-compact] .pw-dir-foot")["grid-area"]).toBe("4 / 1 / auto / -1");
    expect(cssRule(sheet, '.pw-dir-card[data-compact][data-foot="beside"] .pw-dir-foot > .k-btn').flex).toBe("1");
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
