import { describe, expect, it } from "vitest";
import tokens from "../../styles/tokens.css?raw";
import { lab, paintsOf } from "./pigment";
import { render, sizeOf } from "./render";
import { hitsOf, MEDIA, type Medium, type Scene, STROKE_HEIGHT, strokeStyle } from "./scene";

const VIVID = [
  { hex: "#ffcf1a", share: 0.3 },
  { hex: "#e5254d", share: 0.26 },
  { hex: "#0f63d6", share: 0.2 },
  { hex: "#12a37a", share: 0.14 },
  { hex: "#7a2bd0", share: 0.1 },
];
const SEEDS = Array.from({ length: 6 }, (_, i) => strokeStyle(`image-${i}`).seed);

/** 日夜的纸色，写法同计算样式；取自令牌。 */
const ground = (night: boolean) => {
  const hex = /--surface: light-dark\((#\w{6}), (#\w{6})\)/.exec(tokens)![night ? 2 : 1];
  const rgb = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return { night, paper: `rgb(${rgb.join(", ")})`, hex };
};

const sceneOf = (medium: Medium, patch: Partial<Scene> = {}): Scene => ({
  medium,
  seed: SEEDS[0],
  colors: VIVID,
  width: 280,
  height: STROKE_HEIGHT,
  scale: 1,
  ...ground(false),
  focus: -1,
  ...patch,
});

function draw(scene: Scene) {
  const { width, height } = sizeOf(scene);
  const out = new Uint8ClampedArray(width * height * 4);
  render(scene, out);
  return out;
}

const hexOf = (rgb: Iterable<number>) => `#${[...rgb].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const apart = (a: string, b: string) => {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
/** 中间这几行，避开上下两条毛边。 */
const ROWS = Array.from({ length: 28 }, (_, i) => 10 + i);

/** 一段里颜料的主体颜色：各通道的中位数。 */
function bodyColor(out: Uint8ClampedArray, width: number, from: number, to: number) {
  const channels: number[][] = [[], [], []];
  for (const y of ROWS)
    for (let x = Math.ceil(from); x < to; x++) {
      const at = (y * width + x) * 4;
      if (out[at + 3] >= 128) for (const c of [0, 1, 2]) channels[c].push(out[at + c]);
    }
  return hexOf(channels.map((values) => values.sort((a, b) => a - b)[values.length >> 1]));
}

/** 看上去的分界在哪：每行数左边那种颜色铺到第几个像素，再平均。 */
function visibleSeam(out: Uint8ClampedArray, scene: Scene, near: number, left: string, right: string) {
  const from = Math.round(near) - 12;
  let count = 0;
  for (const y of ROWS)
    for (let x = from; x < from + 24; x++) {
      const at = (y * scene.width + x) * 4;
      const color = hexOf(out.slice(at, at + 3));
      if (apart(color, left) < apart(color, right)) count++;
    }
  return from + count / ROWS.length;
}

describe("冲淡后的颜色", () => {
  const thin = (hex: string, night: boolean) => {
    const [{ thin }] = paintsOf(sceneOf("watercolor", { colors: [{ hex, share: 1 }], ...ground(night) }));
    return { a: thin[1], b: thin[2], tinted: Math.hypot(thin[1], thin[2]) };
  };

  it.each([false, true])("纯灰、纯黑、纯白冲淡后仍是灰，不偏紫也不借纸色（夜间：%s）", (night) => {
    for (const hex of ["#000000", "#333333", "#888888", "#cccccc", "#ffffff"])
      expect(thin(hex, night).tinted, hex).toBeLessThan(1e-3);
  });

  it("日间略带色相的深灰仍退成一点墨紫，只差一级的灰看不出变色", () => {
    expect(thin("#302f33", false).b).toBeLessThan(-0.01);
    for (const night of [false, true]) expect(thin("#888889", night).tinted).toBeLessThan(0.01);
  });
});

describe.each(MEDIA)("%s", (medium) => {
  it("同一张图每次画出来都一样，换一张图纹路就不同", () => {
    const first = draw(sceneOf(medium));
    const other = draw(sceneOf(medium, { seed: SEEDS[1] }));
    expect(draw(sceneOf(medium))).toEqual(first);
    expect(other).not.toEqual(first);
  });

  it("每段的主体颜色就是它的色值，日夜都是；看其中一种时它不变色，别的退淡", () => {
    for (const night of [false, true]) {
      const idle = draw(sceneOf(medium, ground(night)));
      const looking = draw(sceneOf(medium, { ...ground(night), focus: 1 }));
      const hits = hitsOf(medium, VIVID, 280);
      for (const [i, { hex }] of VIVID.entries()) {
        expect(apart(bodyColor(idle, 280, hits[i], hits[i + 1]), hex), hex).toBeLessThan(0.06);
        const away = apart(bodyColor(looking, 280, hits[i], hits[i + 1]), hex);
        if (i === 1) expect(away, hex).toBeLessThan(0.06);
        else expect(away, hex).toBeGreaterThan(0.1);
      }
    }
  });

  it("点击的分界就在看上去的分界上", () => {
    const hits = hitsOf(medium, VIVID, 280);
    // 马克笔两种颜色本来就叠着 5 px 上下，叠处算更深的那种。
    const allowed = medium === "marker" ? 3 : 2;
    for (const k of [1, 2, 3, 4]) {
      const seams = SEEDS.map((seed) => {
        const scene = sceneOf(medium, { seed });
        return visibleSeam(draw(scene), scene, hits[k], VIVID[k - 1].hex, VIVID[k].hex);
      });
      const average = seams.reduce((sum, x) => sum + x, 0) / seams.length;
      expect(Math.abs(average - hits[k]), `第 ${k} 道`).toBeLessThan(allowed);
    }
  });

  it("贴近纸色的白与黑在日夜的纸上都留得下边；上下不画出画布", () => {
    const colors = [
      { hex: "#ffffff", share: 0.6 },
      { hex: "#000000", share: 0.4 },
    ];
    for (const night of [false, true]) {
      const out = draw(sceneOf(medium, { colors, ...ground(night) }));
      // 白底上的白、夜里的黑：沿上沿找一圈，总有和纸分得开的颜料。
      const [from, to] = night ? [190, 250] : [30, 150];
      let edge = 0;
      for (let x = from; x < to; x++) {
        const strongest = Math.max(
          ...Array.from({ length: 14 }, (_, y) => {
            const at = (y * 280 + x) * 4;
            return (out[at + 3] / 255) * apart(hexOf(out.slice(at, at + 3)), ground(night).hex);
          }),
        );
        if (strongest > 0.04) edge++;
      }
      expect(edge / (to - from), night ? "夜" : "日").toBeGreaterThan(0.9);
      for (let x = 0; x < 280; x++)
        for (const y of [0, STROKE_HEIGHT - 1]) expect(out[(y * 280 + x) * 4 + 3]).toBeLessThan(50);
    }
  });

  it("只有一种颜色、按 2 倍屏画、面板拖到最窄都画得成", () => {
    const one = draw(sceneOf(medium, { colors: VIVID.slice(0, 1), width: 168, scale: 2 }));
    expect(one).toHaveLength(336 * 96 * 4);
    expect(one[(48 * 336 + 168) * 4 + 3]).toBeGreaterThan(200);
  });
});
