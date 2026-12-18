import { describe, expect, it } from "vitest";
import { easeLength, pageTarget, scrollForDrag, thumbLength, thumbOffset } from "./geometry";

describe("滑块长度", () => {
  it("按看得见的比例占轨道", () => {
    // 1000 高的内容露出 100：一成，轨道 400 → 40；没到 40% 上限，也高过 32 下限。
    expect(thumbLength({ client: 100, content: 1000, track: 400 })).toBe(40);
  });

  it("内容只比视口高一点时，最长占轨道的 40%", () => {
    expect(thumbLength({ client: 380, content: 400, track: 400 })).toBe(160);
  });

  it("内容很长时最短 32 px", () => {
    expect(thumbLength({ client: 100, content: 100_000, track: 400 })).toBe(32);
  });

  it("轨道短到 40% 不足 32 px 时仍取 32，但不超过轨道", () => {
    expect(thumbLength({ client: 50, content: 60, track: 60 })).toBe(32);
    expect(thumbLength({ client: 20, content: 30, track: 20 })).toBe(20);
  });

  it("不溢出时没有滑块", () => {
    expect(thumbLength({ client: 400, content: 400, track: 400 })).toBe(0);
  });
});

describe("滑块位置", () => {
  it("跟着滚动位置在轨道里走", () => {
    const at = (scroll: number) => thumbOffset({ scroll, client: 100, content: 1100, track: 400, length: 40 });
    expect(at(0)).toBe(0);
    expect(at(500)).toBe(180);
    expect(at(1000)).toBe(360);
  });

  it("越界的滚动位置（回弹、内容刚变短）钉在两端", () => {
    const at = (scroll: number) => thumbOffset({ scroll, client: 100, content: 1100, track: 400, length: 40 });
    expect(at(-20)).toBe(0);
    expect(at(1300)).toBe(360);
  });
});

describe("拖动滑块", () => {
  it("按比例换成滚动距离：滑块走完空余轨道，内容走完可滚范围", () => {
    const drag = (from: number, delta: number) =>
      scrollForDrag({ from, delta, client: 100, content: 1100, track: 400, length: 40 });
    expect(drag(0, 180)).toBe(500);
    expect(drag(500, -90)).toBe(250);
  });

  it("不会滚出两端", () => {
    const drag = (from: number, delta: number) =>
      scrollForDrag({ from, delta, client: 100, content: 1100, track: 400, length: 40 });
    expect(drag(0, -50)).toBe(0);
    expect(drag(900, 400)).toBe(1000);
  });
});

describe("点轨道翻页", () => {
  it("点在滑块下方向下翻 90% 视口，上方向上翻", () => {
    expect(pageTarget({ scroll: 0, client: 200, content: 2000, direction: 1 })).toBe(180);
    expect(pageTarget({ scroll: 500, client: 200, content: 2000, direction: -1 })).toBe(320);
  });

  it("不翻过两端", () => {
    expect(pageTarget({ scroll: 1750, client: 200, content: 2000, direction: 1 })).toBe(1800);
    expect(pageTarget({ scroll: 100, client: 200, content: 2000, direction: -1 })).toBe(0);
  });
});

describe("长度缓动", () => {
  it("每帧按 1 − e^(−14·dt) 靠近目标", () => {
    const next = easeLength(100, 200, 1 / 60);
    expect(next).toBeCloseTo(100 + 100 * (1 - Math.exp(-14 / 60)), 6);
  });

  it("离目标不到半像素就到位，循环可以停", () => {
    expect(easeLength(199.7, 200, 1 / 60)).toBe(200);
  });

  it("长时间没有帧（窗口在后台）时一步到位，不越过目标", () => {
    expect(easeLength(100, 200, 5)).toBe(200);
  });
});
