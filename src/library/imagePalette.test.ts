import { describe, expect, it } from "vitest";
import { type PaletteColor, paletteOf } from "./imagePalette";

type Rgb = [r: number, g: number, b: number];

const pixels = (...runs: [count: number, r: number, g: number, b: number, a?: number][]) =>
  new Uint8ClampedArray(runs.flatMap(([count, r, g, b, a = 255]) => Array(count).fill([r, g, b, a]).flat()));

/** 十个一行，从上往下铺：没有哪种颜色从三边围住画面。 */
const strips = (...runs: Parameters<typeof pixels>) => paletteOf(pixels(...runs), 10);

/** 一张方图：先铺满底色，再一块一块盖上去。 */
const SIDE = 60;
type Block = [x: number, y: number, width: number, height: number, rgb: Rgb];
function picture(ground: Rgb | ((x: number, y: number) => Rgb), ...blocks: Block[]) {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  const put = (x: number, y: number, rgb: Rgb) => data.set([...rgb, 255], (y * SIDE + x) * 4);
  for (let y = 0; y < SIDE; y++)
    for (let x = 0; x < SIDE; x++) put(x, y, typeof ground === "function" ? ground(x, y) : ground);
  for (const [left, top, width, height, rgb] of blocks)
    for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) put(x, y, rgb);
  return data;
}

const WHITE: Rgb = [255, 255, 255];
const INK: Rgb = [42, 44, 58];
const TIE: Rgb = [43, 143, 214];
/** 白发、白衣、深色裙子，勾着线；领带不到画面的 2%。站到图的下边。 */
const GIRL: Block[] = [
  [15, 5, 30, 55, INK],
  [16, 6, 28, 10, [214, 218, 229]],
  [16, 16, 28, 7, [186, 187, 214]],
  [16, 24, 28, 14, WHITE],
  [16, 39, 28, 8, [51, 56, 76]],
  [16, 47, 28, 13, [134, 151, 180]],
  [28, 24, 4, 14, TIE],
];
/** 白发、白衣，身子是一大片深色。 */
const DARK: Block[] = [
  [15, 5, 30, 55, INK],
  [16, 6, 28, 8, [214, 218, 229]],
  [16, 16, 28, 6, WHITE],
];

const hexes = (colors: PaletteColor[]) => colors.map(({ hex }) => hex);
const shareOf = (colors: PaletteColor[], hex: string) => colors.find((color) => color.hex === hex)?.share ?? 0;
const whole = (colors: PaletteColor[]) => colors.reduce((sum, { share }) => sum + share, 0);

describe("从图里取主色", () => {
  it("按占的面积从大到小排，各段比例加起来是 1", () => {
    const colors = strips([50, 240, 230, 210], [40, 40, 60, 120], [10, 200, 40, 60]);
    expect(hexes(colors)).toEqual(["#f0e6d2", "#283c78", "#c8283c"]);
    expect(colors.map((c) => c.share)).toEqual([0.5, 0.4, 0.1]);
  });

  it("相近的颜色合成一段", () => {
    expect(strips([50, 100, 100, 100], [50, 118, 118, 118])).toHaveLength(1);
  });

  it("透明的像素不算；全透明时没有颜色", () => {
    expect(strips([90, 0, 0, 0, 0], [10, 200, 40, 60])).toEqual([{ hex: "#c8283c", share: 1 }]);
    expect(strips([10, 0, 0, 0, 0])).toEqual([]);
  });

  it("最多取 limit 种，鲜艳的小块排在大片灰之前", () => {
    const colors = paletteOf(pixels([45, 128, 128, 128], [40, 30, 30, 30], [15, 230, 20, 40]), 10, 2);
    expect(hexes(colors)).toContain("#e61428");
  });
});

describe("包住画面的平整底色", () => {
  it("白底不挤占色卡：白发白衣的白和蓝领带都在", () => {
    const colors = paletteOf(picture(WHITE, ...GIRL), SIDE);
    expect(shareOf(colors, "#ffffff")).toBeGreaterThan(0.15);
    expect(shareOf(colors, "#ffffff")).toBeLessThan(0.35);
    expect(hexes(colors)).toContain("#2b8fd6");
    expect(hexes(colors)).toHaveLength(5);
    expect(whole(colors)).toBeCloseTo(1);
  });

  it.each([
    ["黑", [0, 0, 0], "#000000"],
    ["粉", [244, 169, 189], "#f4a9bd"],
  ] satisfies [string, Rgb, string][])("%s底也一样：底色留着，不比画里最大的颜色长", (_, ground, hex) => {
    const colors = paletteOf(picture(ground, ...GIRL), SIDE);
    expect(shareOf(colors, hex)).toBeGreaterThan(0.1);
    expect(shareOf(colors, hex)).toBeLessThanOrEqual(
      Math.max(...colors.filter((c) => c.hex !== hex).map((c) => c.share)),
    );
    expect(hexes(colors)).toEqual(expect.arrayContaining(["#ffffff", "#2b8fd6"]));
    expect(whole(colors)).toBeCloseTo(1);
  });

  // 1.5% 的分母是底色以外的像素加上补回的底色，不是全图：白发白衣这张约 1700，深色主体那张 2740，全图是 3600。
  it.each([
    ["白发白衣", GIRL.slice(0, -1), 24, 6, false],
    ["白发白衣", GIRL.slice(0, -1), 24, 7, true],
    ["白发白衣", GIRL.slice(0, -1), 24, 12, true],
    ["白发白衣", GIRL.slice(0, -1), 24, 14, true],
    ["深色主体", DARK, 30, 10, false],
    ["深色主体", DARK, 30, 11, true],
    ["深色主体", DARK, 30, 14, true],
  ] satisfies [string, Block[], number, number, boolean][])("%s上的蓝领带", (_, subject, top, height, listed) => {
    const colors = paletteOf(picture(WHITE, ...subject, [28, top, 4, height, TIE]), SIDE);
    expect(hexes(colors).includes("#2b8fd6")).toBe(listed);
  });

  it("领带分三种深浅、合起来只占全图 1.2% 时也列得出", () => {
    const colors = paletteOf(
      picture(
        WHITE,
        ...GIRL.slice(0, -1),
        [27, 24, 7, 2, [53, 165, 218]],
        [27, 26, 7, 2, [39, 104, 182]],
        [27, 28, 7, 2, [31, 70, 150]],
      ),
      SIDE,
    );
    expect(shareOf(colors, "#2768b6")).toBeGreaterThan(0.02);
    expect(hexes(colors)).toContain("#ffffff");
  });

  it("零散的杂色和几粒蓝点不算点缀色", () => {
    const withSpecks = (...bits: Block[]) =>
      hexes(paletteOf(picture(WHITE, ...GIRL.slice(0, -1), ...bits), SIDE)).sort();
    const hues: Rgb[] = [
      [1, 0, 0],
      [1, 0.5, 0],
      [1, 1, 0],
      [0.5, 1, 0],
      [0, 1, 0],
      [0, 1, 0.5],
      [0, 1, 1],
      [0, 0.5, 1],
      [0, 0, 1],
      [0.5, 0, 1],
      [1, 0, 1],
      [1, 0, 0.5],
    ];
    const at = (i: number): [number, number] => [17 + (i % 6) * 4, 7 + Math.floor(i / 6) * 8];
    const specks = [255, 190, 130].flatMap((light, k) =>
      hues.map(([r, g, b], i): Block => [...at(k * 12 + i), 1, 1, [r * light, g * light, b * light]]),
    );
    const dots = Array.from({ length: 12 }, (_, i): Block => [...at(i * 3), 1, 1, TIE]);
    expect(withSpecks(...specks)).toEqual(withSpecks());
    expect(withSpecks(...dots)).toEqual(withSpecks());
  });

  it("几粒鲜艳的杂点不顶掉真正的点缀色", () => {
    const colors = paletteOf(
      picture(
        WHITE,
        [15, 5, 30, 20, [150, 150, 150]],
        [15, 25, 30, 13, [80, 80, 80]],
        [15, 38, 30, 7, [10, 10, 10]],
        [20, 8, 10, 1, [0, 60, 180]],
        [20, 9, 10, 1, [16, 76, 196]],
        [20, 10, 10, 1, [0, 36, 164]],
        [20, 20, 11, 1, [255, 0, 0]],
      ),
      SIDE,
    );
    expect(hexes(colors).sort()).toEqual(["#003cb4", "#0a0a0a", "#505050", "#969696", "#ffffff"]);
  });

  it("给点缀色腾位置时，不换掉画里的大块颜色", () => {
    // 大块的灰夹在中间，旁边一小块灰离它最近、离别的都远。
    const colors = paletteOf(
      picture(
        WHITE,
        [15, 5, 30, 26, [120, 120, 120]],
        [15, 31, 30, 7, [150, 150, 150]],
        [15, 38, 30, 11, [70, 76, 84]],
        [15, 49, 30, 11, [20, 22, 30]],
        [28, 8, 5, 10, [230, 40, 50]],
      ),
      SIDE,
    );
    expect(hexes(colors)).toEqual(expect.arrayContaining(["#ffffff", "#787878", "#464c54", "#14161e", "#e62832"]));
  });

  it("点缀色分深浅、又靠近一块灰蓝时，换进来的那种留得住", () => {
    // 两种蓝各自不到 1.5%；深的那种挑进来，浅的会算进灰蓝，要挑浅的才留得住。
    const colors = paletteOf(
      picture(
        WHITE,
        [15, 5, 30, 16, [55, 85, 115]],
        [15, 21, 30, 14, [120, 120, 120]],
        [15, 35, 30, 13, [185, 185, 185]],
        [15, 48, 30, 12, [20, 22, 30]],
        [28, 6, 5, 4, [20, 80, 150]],
        [28, 11, 5, 4, [0, 30, 150]],
      ),
      SIDE,
    );
    expect(hexes(colors)).toContain("#145096");
    expect(hexes(colors)).toHaveLength(5);
  });

  it("给点缀色腾位置时，和底色接近的大块颜色也不换掉", () => {
    const colors = paletteOf(
      picture(
        WHITE,
        [15, 5, 30, 22, [225, 225, 225]],
        [15, 27, 30, 12, [120, 120, 120]],
        [15, 39, 30, 11, [70, 76, 84]],
        [15, 50, 30, 10, [20, 22, 30]],
        [28, 8, 5, 10, [230, 40, 50]],
      ),
      SIDE,
    );
    expect(hexes(colors)).toEqual(expect.arrayContaining(["#ffffff", "#e1e1e1", "#e62832"]));
  });

  it("主体外面有一圈抗锯齿的浅边时，底色仍算平整", () => {
    const colors = paletteOf(picture(WHITE, [16, 4, 28, 56, [240, 240, 240]], [17, 5, 26, 55, INK]), SIDE);
    expect(shareOf(colors, "#2a2c3a")).toBeCloseTo(0.5);
  });

  it("几种深浅凑成一种点缀色时，挑够得着它们的那种", () => {
    const colors = paletteOf(
      picture(
        WHITE,
        [15, 5, 30, 16, [185, 185, 185]],
        [15, 21, 30, 14, [120, 120, 120]],
        [15, 35, 30, 13, [70, 76, 84]],
        [15, 48, 30, 12, [20, 22, 30]],
        [28, 6, 7, 2, [0, 32, 160]],
        [28, 9, 4, 4, [16, 48, 176]],
        [28, 14, 5, 3, [0, 0, 112]],
      ),
      SIDE,
    );
    expect(hexes(colors)).toContain("#0020a0");
  });

  it("边上最多的颜色不是底色时，仍找得到底色", () => {
    const colors = paletteOf(
      picture(WHITE, [15, 0, 29, 10, INK], [0, 31, 20, 29, INK], [40, 31, 20, 29, INK], [0, 59, 60, 1, INK]),
      SIDE,
    );
    expect(colors.map((c) => c.share)).toEqual([0.5, 0.5]);
  });

  it("画里的颜色全都鲜艳时，底色也还在", () => {
    const stripes: Rgb[] = [
      [220, 30, 40],
      [30, 160, 60],
      [40, 70, 210],
      [240, 190, 30],
      [190, 40, 200],
      [20, 190, 200],
    ];
    const colors = paletteOf(picture(WHITE, ...stripes.map((rgb, i): Block => [15, 6 + i * 8, 30, 8, rgb])), SIDE);
    expect(hexes(colors)).toContain("#ffffff");
    expect(hexes(colors)).toHaveLength(5);
  });

  it("主体和底同色又没有勾线时，这种颜色照样留着", () => {
    const colors = paletteOf(picture(WHITE, [20, 20, 20, 12, INK], [25, 40, 10, 6, [200, 90, 110]]), SIDE);
    expect(shareOf(colors, "#ffffff")).toBeGreaterThan(0.3);
    expect(hexes(colors)).toEqual(expect.arrayContaining(["#2a2c3a", "#c85a6e"]));
  });

  it("近纯色和单色的图仍按面积算", () => {
    expect(paletteOf(picture(WHITE), SIDE)).toEqual([{ hex: "#ffffff", share: 1 }]);
    const [paper, mark] = paletteOf(picture(WHITE, [50, 52, 9, 7, INK]), SIDE);
    expect(paper).toEqual({ hex: "#ffffff", share: 1 - 63 / SIDE ** 2 });
    expect(mark).toEqual({ hex: "#2a2c3a", share: 63 / SIDE ** 2 });
  });

  it("渐变底不算平整底色，仍按面积算", () => {
    const sky = (_: number, y: number): Rgb => [255 - y * 2, 220 - y, 180 + y];
    const colors = paletteOf(picture(sky, [20, 30, 20, 30, INK]), SIDE);
    expect(shareOf(colors, "#2a2c3a")).toBeCloseTo(600 / SIDE ** 2);
  });

  it("四边平整、往里慢慢变暗的光晕也不算，仍按面积算", () => {
    const glow = (x: number, y: number): Rgb => {
      const shade = Math.max(60, Math.min(255, 255 - (28 - Math.hypot(x - 29.5, y - 29.5)) * 8));
      return [shade, shade, shade];
    };
    const colors = paletteOf(picture(glow, [26, 26, 8, 8, [200, 30, 40]]), SIDE);
    expect(shareOf(colors, "#c81e28")).toBeCloseTo(64 / SIDE ** 2);
  });

  it("只占上半边的天不算底色，仍按面积算", () => {
    const colors = paletteOf(picture([120, 180, 230], [0, 30, 60, 30, [70, 110, 60]]), SIDE);
    expect(colors.map((c) => c.share)).toEqual([0.5, 0.5]);
  });
});
