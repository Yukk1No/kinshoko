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

  it("操作在头像右边那一条里，不另起一行；窄卡才移到下面", () => {
    const foot = '.pw-dir-card[data-mode="grid"] .pw-dir-foot > *';
    expect(grid["grid-template-rows"].split(" "), "作品、名字、近况三行").toHaveLength(3);
    expect(cssRule(sheet, foot)["grid-area"]).toBe("2 / 4 / -1 / auto");
    expect(cssRule(sheet, `[data-narrow] ${foot}`)["grid-area"]).toBe("4 / 1 / auto / -1");
    // 头像那一列的宽含右边的 10 px，与列表、卷首的间距相同。
    const column = Number.parseFloat(grid["grid-template-columns"]);
    const size = Number.parseFloat(cssRule(flatCss(artist), ".pw-avatar").width);
    expect(column - size).toBe(Number.parseFloat(cssRule(flatCss(artist), ".pw-identity").gap));
  });

  it("宽卡订阅键与纸面小按钮同高，悬停与键盘聚焦用强调色", () => {
    expect(cssRule(sheet, ".k-btn.is-sm.pw-dir-tray")).toMatchObject({ width: "28px", padding: "0" });
    expect(cssRule(sheet, ".pw-dir-tray:is(:hover, :focus-visible):not(:disabled)").color).toBe("var(--accent-strong)");
  });

  it("虚拟列表算的卡高与样式里的行高、行距、内边距对得上", () => {
    const px = (value: string) => (value.match(/\d+(?=px)/g) ?? []).map(Number);
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    const chrome = (padding: number[], rows: number[]) =>
      padding[0] + padding.at(-1)! + sum(rows) + rows.length * px(grid.gap)[0];
    const narrow = cssRule(sheet, '[data-narrow] .pw-dir-card[data-mode="grid"]');
    const meta = cssRule(sheet, '[data-narrow] .pw-dir-card[data-mode="grid"] .pw-dir-meta');
    const rows = px(grid["grid-template-rows"]);
    const narrowRows = px(narrow["grid-template-rows"]);
    expect(rows[1], "一行近况").toBeGreaterThanOrEqual(px(cssRule(sheet, ".pw-dir-meta").height)[0]);
    expect(narrowRows[1], "窄卡两行近况").toBeGreaterThanOrEqual(2 * px(meta["line-height"])[0]);
    expect(Number(/GRID_CHROME = (\d+)/.exec(index)?.[1])).toBe(chrome(px(grid.padding), rows));
    expect(Number(/NARROW_CHROME = (\d+)/.exec(index)?.[1])).toBe(
      chrome([px(grid.padding)[0], px(narrow["padding-bottom"])[0]], narrowRows),
    );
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
