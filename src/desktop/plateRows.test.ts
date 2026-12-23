import { describe, expect, it } from "vitest";
import { PLATE_GAP, plateBoxes, plateRatio, plateTarget } from "./plateRows";

const placement = (rotation: number) => ({ x: 0, y: 0, scale: 1, flipH: false, flipV: false, rotation });
const shape = (extra: Partial<Parameters<typeof plateRatio>[0]> = {}) => ({
  crop: null,
  sourceWidth: 300,
  sourceHeight: 200,
  placement: placement(0),
  ...extra,
});

describe("一张钉图的宽高比", () => {
  it("整图按原图，局部按选区，转过四分之一圈时宽高对调", () => {
    expect(plateRatio(shape())).toBe(1.5);
    expect(plateRatio(shape({ placement: placement(1) }))).toBeCloseTo(1 / 1.5);
    expect(plateRatio(shape({ placement: placement(2) }))).toBe(1.5);
    const crop = { x: 10, y: 10, width: 100, height: 50 };
    expect(plateRatio(shape({ crop }))).toBe(2);
    expect(plateRatio(shape({ crop, placement: placement(3) }))).toBe(0.5);
  });

  it("条漫与全景留得下移出按钮；尺寸没有记录时按方形", () => {
    expect(plateRatio(shape({ sourceWidth: 100, sourceHeight: 2000 }))).toBe(0.4);
    expect(plateRatio(shape({ sourceWidth: 2000, sourceHeight: 100 }))).toBe(4);
    expect(plateRatio(shape({ sourceWidth: 0, sourceHeight: 0 }))).toBe(1);
  });
});

describe("排成齐边的几行", () => {
  const ratios = [0.7, 1.5, 0.75, 1, 1.8, 0.66, 1.33];
  const rowsOf = (boxes: ReturnType<typeof plateBoxes>["boxes"]) =>
    [...new Set(boxes.map((b) => b.top))].map((top) => boxes.filter((b) => b.top === top));

  it("先后不变、每张保持原比例，多张的行正好排到右边", () => {
    const { boxes, height } = plateBoxes(ratios, 216, 128);
    expect(boxes).toHaveLength(ratios.length);
    boxes.forEach((box, i) => {
      expect(box.width / box.height).toBeCloseTo(ratios[i]!);
    });
    for (const row of rowsOf(boxes)) {
      const last = row.at(-1)!;
      expect(last.left + last.width).toBeLessThanOrEqual(216.001);
      if (row.length > 1) expect(last.left + last.width).toBeCloseTo(216);
    }
    const bottom = boxes.at(-1)!;
    expect(height).toBeCloseTo(bottom.top + bottom.height);
  });

  it("行与行之间隔一个空隙，不重叠", () => {
    const rows = rowsOf(plateBoxes(ratios, 160, 104).boxes);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]![0]!.top - (rows[i - 1]![0]!.top + rows[i - 1]![0]!.height)).toBeCloseTo(PLATE_GAP);
    }
  });

  it("只有一张竖图时不占满整栏；没有图时高度为 0", () => {
    expect(plateBoxes([0.6], 216, 128).boxes[0]!.height).toBe(184);
    expect(plateBoxes([], 216, 128)).toEqual({ boxes: [], height: 0 });
  });

  it("图越多行越矮，侧栏窄时也减小", () => {
    expect([4, 12, 30].map((n) => plateTarget(n, 216))).toEqual([128, 96, 76.8]);
    expect(plateTarget(4, 160)).toBe(104);
  });
});
