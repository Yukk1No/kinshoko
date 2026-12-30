// 从图上取色：3×3 的平均、最外一圈往里让，和小牌让开取色点。
import { describe, expect, it } from "vitest";
import { averageOf, pixelAt, placeBeside } from "./eyedrop";

const px = (...list: number[][]) => new Uint8ClampedArray(list.flat());

describe("取到的颜色", () => {
  it("几个像素取平均，透明的不算", () => {
    expect(averageOf(px([200, 0, 0, 255], [100, 0, 0, 255]))).toBe("#960000");
    expect(averageOf(px([200, 10, 30, 255], [0, 0, 0, 0]))).toBe("#c80a1e");
    expect(averageOf(px([1, 2, 3, 0]))).toBeNull();
  });

  it("点在最边上时往里让一格", () => {
    expect(pixelAt({ u: 0, v: 0.999 }, 100, 50)).toEqual({ x: 1, y: 48 });
    expect(pixelAt({ u: 0.5, v: 0.5 }, 100, 50)).toEqual({ x: 50, y: 25 });
  });
});

describe("小牌放在哪里", () => {
  const stages = [
    { width: 1100, height: 800 },
    { width: 640, height: 430 },
    { width: 420, height: 700 },
  ];
  const card = { width: 344, height: 236 };
  const live = { width: 210, height: 60 };
  it.each([
    ["停住的色样纸", card, true],
    ["跟着指针的小牌", live, false],
  ])("%s：不出画面，也不盖住取色点", (_, size, held) => {
    for (const stage of stages)
      for (let u = 0.04; u < 1; u += 0.08)
        for (let v = 0.04; v < 1; v += 0.08) {
          const at = { x: stage.width * u, y: stage.height * v };
          const put = placeBeside(at, size, stage, held);
          expect(put.left).toBeGreaterThanOrEqual(8);
          expect(put.left + size.width).toBeLessThanOrEqual(stage.width - 8);
          expect(put.top).toBeGreaterThanOrEqual(12);
          expect(put.top + size.height).toBeLessThanOrEqual(stage.height - 12);
          const covers =
            at.x > put.left && at.x < put.left + size.width && at.y > put.top && at.y < put.top + size.height;
          // 两边和上下都放不下时躲不开：只有极窄的画面正中会这样
          const room =
            Math.max(at.x, stage.width - at.x) > size.width + 46 ||
            Math.max(at.y, stage.height - at.y) > size.height + 46;
          if (room) expect(covers, `${stage.width}：${at.x},${at.y}`).toBe(false);
        }
  });
});
