import { expect, it } from "vitest";
import { placeCard } from "./place";

const card = { w: 340, h: 140 };
const view = { w: 1280, h: 800 };
const hits = (a: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + card.w && a.y < b.y + b.h && b.y < a.y + card.h;

it("贴在要点的地方下面，留出箭头的空", () => {
  const ring = { x: 600, y: 12, w: 300, h: 40 };
  const spot = placeCard({ card, view, ring });
  expect(spot.y).toBe(106);
  expect(spot.x).toBeGreaterThan(300);
  expect(spot.x).toBeLessThan(900);
});

it("右上角的关闭按钮：往窗口里面放，不出边", () => {
  const spot = placeCard({ card, view, ring: { x: 1240, y: 8, w: 32, h: 32 } });
  expect(spot.x + card.w).toBeLessThanOrEqual(view.w - 12);
  expect(spot.y).toBeGreaterThan(40);
});

it("不盖住要点的东西，也不盖住刚打开的菜单", () => {
  const ring = { x: 900, y: 60, w: 180, h: 32 };
  const menu = { x: 890, y: 50, w: 200, h: 260 };
  const spot = placeCard({ card, view, ring, avoid: [menu] });
  expect(hits(spot, ring)).toBe(false);
  expect(hits(spot, menu)).toBe(false);
});

it("不压到顶栏和左边的图标栏", () => {
  // 导入菜单开着，卡片挪到菜单左边；圈着图标栏里的按钮，卡片放在它下面。
  const menu = { x: 734, y: 64, w: 218, h: 152 };
  const item = { x: 740, y: 71, w: 206, h: 32 };
  const spot = placeCard({ card, view: { w: 1130, h: 800 }, ring: item, avoid: [menu] });
  expect(hits(spot, menu)).toBe(false);
  expect(spot.y).toBeGreaterThanOrEqual(64);
  expect(placeCard({ card, view, ring: { x: 8, y: 56, w: 40, h: 40 } }).x).toBeGreaterThanOrEqual(64);
});

it("没有要圈的、或圈的是墙上的图，就待在左下角", () => {
  expect(placeCard({ card, view, ring: null })).toEqual({ x: 76, y: 640 });
  expect(placeCard({ card, view, ring: { x: 320, y: 80, w: 200, h: 260 }, near: false })).toEqual({ x: 76, y: 640 });
});

it("同一句话说着的时候不动；挡住了才换地方", () => {
  const last = { x: 500, y: 300 };
  const ring = { x: 600, y: 12, w: 300, h: 40 };
  expect(placeCard({ card, view, ring, last })).toEqual(last);
  expect(placeCard({ card, view, ring, last, avoid: [{ x: 520, y: 320, w: 100, h: 100 }] })).not.toEqual(last);
});

it("窗口小时不贴着查找框放，中间的图还点得到", () => {
  // 872 × 800 的窗口放大到 200%：第二张图的正中在 (237, 184)，冒烟测试就点这里。
  const small = { w: 436, h: 400 };
  const ring = { x: 108, y: 16, w: 40, h: 40 };
  const stuck = { x: 23, y: 110 };
  const spot = placeCard({ card, view: small, ring, last: stuck });
  expect(hits(spot, { x: 237, y: 184, w: 1, h: 1 })).toBe(false);
  expect(spot.y).toBe(240);
});

it("最小的窗口里也整张看得见", () => {
  const small = { w: 640, h: 480 };
  for (const ring of [null, { x: 596, y: 8, w: 32, h: 32 }, { x: 240, y: 200, w: 160, h: 40 }]) {
    const spot = placeCard({ card: { w: 340, h: 170 }, view: small, ring });
    expect(spot.x).toBeGreaterThanOrEqual(64);
    expect(spot.y).toBeGreaterThanOrEqual(64);
    expect(spot.x + 340).toBeLessThanOrEqual(628);
    expect(spot.y + 170).toBeLessThanOrEqual(468);
  }
});
