// 颜色条件本身：点两次等于没点、几乎一样的不重复加、最多六种、换托盘，以及“预告的那组条件就是点下去的那组”。
import { describe, expect, it } from "vitest";
import {
  addColor,
  colorFilter,
  colorGroups,
  type ColorSearch,
  dropColor,
  dropGroup,
  MOST,
  moveColor,
  NO_COLORS,
  paintColor,
  previewFilter,
  toggleColor,
} from "./colorSearch";
import { PRESETS } from "./naming";
import { apart, toHex, toRgb } from "./oklab";

const hexOf = (name: string) => PRESETS.find((p) => p.name === name)!.hex;
const [SAKURA, PURPLE, YELLOW, BLUE, SKY] = ["sakura", "greyPurple", "warmYellow", "blue", "sky"].map(hexOf);
const search = (...list: (string | [string])[]): ColorSearch => ({
  ...NO_COLORS,
  list: list.map((c) => (typeof c === "string" ? { hex: c, any: false } : { hex: c[0], any: true })),
});
/** 和蓝几乎一样的另一种。 */
const ALMOST = toHex(toRgb(BLUE).map((v) => v + 2));
const hexes = (s: ColorSearch | null) => s?.list.map((c) => c.hex);

describe("加颜色与去掉颜色", () => {
  it("连着点两种，默认都要有，微调的是刚加的那一种", () => {
    const both = addColor(addColor(NO_COLORS, PURPLE)!, SAKURA)!;
    expect(both).toEqual({ ...search(PURPLE, SAKURA), cur: 1 });
  });

  it("点一下找，再点一下去掉", () => {
    const once = toggleColor(NO_COLORS, PURPLE)!;
    expect(hexes(once)).toEqual([PURPLE]);
    expect(hexes(toggleColor(once, PURPLE))).toEqual([]);
  });

  it("相近的两种蓝都留得下；几乎一样的不再加一种，只看着原来那一种", () => {
    expect(hexes(addColor(search(BLUE), SKY))).toEqual([BLUE, SKY]);
    expect(ALMOST).not.toBe(BLUE);
    expect(apart(BLUE, ALMOST)).toBeLessThan(0.045);
    expect(addColor({ ...search(BLUE, YELLOW), cur: 1 }, ALMOST)).toEqual({ ...search(BLUE, YELLOW), cur: 0 });
  });

  it("拖到几乎和另一种重合时停在原处，两种不会并成一种", () => {
    const both = search(BLUE, YELLOW);
    expect(paintColor(both, 1, BLUE)).toBe(both);
    expect(hexes(paintColor(both, 1, SAKURA))).toEqual([BLUE, SAKURA]);
  });

  it("最多六种，第七种不收", () => {
    const six = ["sakura", "greyPurple", "warmYellow", "blue", "grass", "inkBlack"]
      .map(hexOf)
      .reduce<ColorSearch>((s, hex) => addColor(s, hex)!, NO_COLORS);
    expect(six.list).toHaveLength(MOST);
    expect(addColor(six, hexOf("vermilion"))).toBeNull();
    expect(toggleColor(six, hexOf("vermilion"))).toBeNull();
    expect(toggleColor(six, SAKURA)?.list).toHaveLength(5);
  });

  it("去掉前面的一种，微调的仍是原来那一种", () => {
    expect(dropColor({ ...search(PURPLE, SAKURA, YELLOW), cur: 2 }, 0)).toEqual({ ...search(SAKURA, YELLOW), cur: 1 });
  });
});

describe("两只托盘", () => {
  it("放进任选其一只动这一种，接着轮到剩下的一种", () => {
    const moved = moveColor({ ...search(PURPLE, SAKURA), cur: 1 }, 1);
    expect(moved.list).toEqual([
      { hex: PURPLE, any: false },
      { hex: SAKURA, any: true },
    ]);
    expect(moved.cur).toBe(0);
  });

  it("任选其一在顶栏合成一块，去掉时整组去掉", () => {
    const mixed = search([SAKURA], PURPLE, [YELLOW]);
    expect(colorGroups(mixed.list)).toEqual([[1], [0, 2]]);
    expect(hexes(dropGroup(mixed, 0))).toEqual([PURPLE]);
    expect(hexes(dropGroup(mixed, 1))).toEqual([SAKURA, YELLOW]);
  });
});

describe("交给后端的条件", () => {
  it("没有颜色时没有条件；有颜色时按两只托盘分开", () => {
    expect(colorFilter([], "medium")).toBeUndefined();
    expect(colorFilter(search(PURPLE, [SAKURA], [YELLOW]).list, "broad")).toEqual({
      all: [toRgb(PURPLE)],
      any: [toRgb(SAKURA), toRgb(YELLOW)],
      tolerance: "broad",
    });
  });

  it("预告用的那组条件，就是点下去以后的那组", () => {
    for (const from of [NO_COLORS, search(PURPLE), search(PURPLE, [SAKURA], [YELLOW])]) {
      const after = addColor(from, BLUE)!;
      expect(previewFilter(from, BLUE)).toEqual(colorFilter(after.list, after.tolerance));
    }
    // 几乎一样的已经有了：点下去条件不变，预告的也是不变的那组。
    const has = search(BLUE, YELLOW);
    expect(previewFilter(has, ALMOST)).toEqual(colorFilter(has.list, has.tolerance));
    // 拖着第二种走：预告的是换掉它以后的那组。
    expect(previewFilter(has, SAKURA, 1)).toEqual(colorFilter(paintColor(has, 1, SAKURA).list, has.tolerance));
  });
});
