import { beforeEach, expect, it, vi } from "vitest";
import { workers } from "../../test/platform";
import type { Scene } from "./scene";

const scene = (seed: number): Scene => ({
  medium: "knife",
  seed,
  colors: [{ hex: "#38486a", share: 1 }],
  width: 280,
  height: 48,
  scale: 2,
  night: false,
  paper: "rgb(255, 255, 255)",
  focus: -1,
});
const bitmap = () => ({ width: 560, height: 96, close: vi.fn() });
const worker = () => workers().at(-1)!;
const seeds = () => worker().sent.map((sent) => (sent as Scene).seed);

let painter: typeof import("./strokePainter");
beforeEach(async () => {
  vi.resetModules();
  painter = await import("./strokePainter");
});

it("后台一次只画一幅；画过的当场给，不再画", () => {
  const [first, second, again] = [vi.fn(), vi.fn(), vi.fn()];
  painter.orderStroke(scene(1), false, first);
  painter.orderStroke(scene(2), false, second);
  expect(seeds()).toEqual([1]);
  const one = bitmap();
  worker().reply(one);
  expect(first).toHaveBeenCalledExactlyOnceWith(one);
  expect(second).not.toHaveBeenCalled();
  expect(seeds()).toEqual([1, 2]);

  painter.orderStroke(scene(1), false, again);
  expect(again).toHaveBeenCalledExactlyOnceWith(one);
  expect(seeds()).toEqual([1, 2]);
});

it("急着要的插到前面；撤掉的没开始就不画，画到一半的不再通知", () => {
  const [stale, dropped, later, urgent] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
  const cancelStale = painter.orderStroke(scene(1), false, stale);
  const cancelDropped = painter.orderStroke(scene(2), false, dropped);
  painter.orderStroke(scene(3), false, later);
  painter.orderStroke(scene(4), true, urgent);
  cancelStale();
  cancelDropped();
  worker().reply(bitmap());
  worker().reply(bitmap());
  worker().reply(bitmap());
  expect(seeds()).toEqual([1, 4, 3]);
  expect(stale).not.toHaveBeenCalled();
  expect(dropped).not.toHaveBeenCalled();
  expect(urgent).toHaveBeenCalledOnce();
  expect(later).toHaveBeenCalledOnce();

  // 白画的那幅也没浪费：换回那张图时当场就有。
  const back = vi.fn();
  painter.orderStroke(scene(1), false, back);
  expect(back).toHaveBeenCalledOnce();
});

it("只记最近的几十幅，挤出去的位图当场释放；刚用过的不会先被挤掉", () => {
  const drawn = Array.from({ length: painter.KEPT + 1 }, bitmap);
  for (const [i, one] of drawn.entries()) {
    if (i === painter.KEPT) painter.orderStroke(scene(0), false, () => {});
    painter.orderStroke(scene(i), false, () => {});
    worker().reply(one);
  }
  expect(drawn[0].close).not.toHaveBeenCalled();
  expect(drawn[1].close).toHaveBeenCalledOnce();
  expect(drawn.slice(2).every(({ close }) => close.mock.calls.length === 0)).toBe(true);
});

it("后台线程出错时这一幅画不成，后面的换一个新线程接着画", () => {
  const [broken, next] = [vi.fn(), vi.fn()];
  painter.orderStroke(scene(1), false, broken);
  painter.orderStroke(scene(2), false, next);
  const old = worker();
  old.fail();
  expect(broken).toHaveBeenCalledExactlyOnceWith(null);
  expect(old.terminated).toBe(true);
  expect(worker()).not.toBe(old);
  expect(seeds()).toEqual([2]);
  worker().reply(bitmap());
  expect(next).toHaveBeenCalledOnce();
});
