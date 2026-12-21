import { describe, expect, it } from "vitest";
import { cropFromDrag, cropOnScreen, toScreenRect, visibleRegion } from "./crop";

// 查看器里框选局部（#65）：选区按原图像素记，不随查看器缩放平移改变。

// 800×600 的原图在查看器里显示成 400×300 CSS 像素，左上角在 (100, 50)。
const shown = { left: 100, top: 50, width: 400, height: 300 };
const natural = { width: 800, height: 600 };

describe("钉住可见部分", () => {
  it("不保留舞台外和空白处，按原图像素向外取整", () => {
    const viewport = { width: 960, height: 684 };
    const frame = { left: -251, top: -561, width: 1471, height: 1839 };
    expect(visibleRegion(viewport, frame, { width: 480, height: 600 })).toEqual({
      x: 81,
      y: 183,
      width: 315,
      height: 224,
    });
    expect(visibleRegion({ width: 300, height: 700 }, shown, natural)).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 600,
    });
  });

  it("舞台边缘落在小数坐标时，向外取整后仍是整图就不另给局部动作", () => {
    const viewport = { width: 158, height: 119 };
    const original = { width: 100, height: 75 };
    const frame = { left: -0.5, top: -0.25, width: 160, height: 120 };
    // 最右边落在原图的 99.0625 像素处，最后一列仍可见。右移四分之一 CSS 像素后才少一列。
    expect(visibleRegion(viewport, frame, original)).toBeNull();
    expect(visibleRegion(viewport, { ...frame, left: -0.25 }, original)).toEqual({
      x: 0,
      y: 0,
      width: 99,
      height: 75,
    });
  });

  it("整张都看得到、完全在舞台外、尚未排好都没有可钉的局部", () => {
    expect(visibleRegion(natural, shown, natural)).toBeNull();
    expect(visibleRegion(natural, { ...shown, left: natural.width }, natural)).toBeNull();
    expect(visibleRegion({ width: 0, height: 100 }, shown, natural)).toBeNull();
    expect(visibleRegion(natural, { ...shown, width: 0 }, natural)).toBeNull();
  });
});

describe("拖出的选区换算成原图像素", () => {
  it("按显示比例换算，向外取整到整像素", () => {
    expect(cropFromDrag({ x: 110, y: 60 }, { x: 160.2, y: 110 }, shown, natural)).toEqual({
      x: 20,
      y: 20,
      width: 101,
      height: 100,
    });
  });

  it("原始像素下，每个整数边界都落在同一个像素上", () => {
    const size = { width: 100, height: 200 };
    const view = { left: 0, top: 0, ...size };
    for (let y = 0; y < size.height; y++) {
      const x = y % size.width;
      expect(cropFromDrag({ x, y }, { x: x + 1, y: y + 1 }, view, size)).toEqual({ x, y, width: 1, height: 1 });
    }
  });

  it("反向拖也一样", () => {
    expect(cropFromDrag({ x: 160, y: 110 }, { x: 110, y: 60 }, shown, natural)).toEqual({
      x: 20,
      y: 20,
      width: 100,
      height: 100,
    });
  });

  it("拖出图外的部分截掉", () => {
    expect(cropFromDrag({ x: 0, y: 0 }, { x: 150, y: 100 }, shown, natural)).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    expect(cropFromDrag({ x: 450, y: 300 }, { x: 900, y: 900 }, shown, natural)).toEqual({
      x: 700,
      y: 500,
      width: 100,
      height: 100,
    });
  });

  it("没拖动或完全在图外时没有选区", () => {
    expect(cropFromDrag({ x: 120, y: 60 }, { x: 120, y: 60 }, shown, natural)).toBeNull();
    expect(cropFromDrag({ x: 0, y: 0 }, { x: 90, y: 40 }, shown, natural)).toBeNull();
  });

  it("放大时一次拖动可以只框一个原图像素", () => {
    const zoomed = { left: 0, top: 0, width: 8000, height: 6000 };
    expect(cropFromDrag({ x: 31, y: 41 }, { x: 39, y: 49 }, zoomed, natural)).toEqual({
      x: 3,
      y: 4,
      width: 1,
      height: 1,
    });
  });
});

describe("选区画在查看器上", () => {
  it("随查看器的缩放平移换算回 CSS 像素", () => {
    const crop = { x: 20, y: 20, width: 100, height: 100 };
    expect(cropOnScreen(crop, shown, natural)).toEqual({ x: 110, y: 60, width: 50, height: 50 });
    expect(cropOnScreen(crop, { left: -40, top: 0, width: 1600, height: 1200 }, natural)).toEqual({
      x: 0,
      y: 40,
      width: 200,
      height: 200,
    });
  });

  it("换成相对窗口客户区的物理像素", () => {
    expect(toScreenRect({ x: 110, y: 60, width: 50, height: 50 }, { left: 0, top: 40 }, 1.5)).toEqual({
      x: 165,
      y: 150,
      width: 75,
      height: 75,
    });
  });

  it("水平翻转时选区拖动与舞台绘制互逆映射", () => {
    // 舞台 400×300 左上角 (100, 50)，翻转后右侧 (440, 60)..(490, 110) 对应原图左上角 (20, 20)..(120, 120)。
    const crop = cropFromDrag({ x: 440, y: 60 }, { x: 490, y: 110 }, shown, natural, true);
    expect(crop).toEqual({ x: 20, y: 20, width: 100, height: 100 });
    expect(cropOnScreen(crop!, shown, natural, true)).toEqual({ x: 440, y: 60, width: 50, height: 50 });
  });
});
