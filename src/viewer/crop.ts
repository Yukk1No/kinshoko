// 查看器里框选局部（#65）。选区按原图像素记：查看器缩放、平移时边界不变，钉成局部钉图后也不变。
// 纯函数，便于测试。

import type { Region } from "../bindings/Region";
import type { ScreenRect } from "../bindings/ScreenRect";

export interface Point {
  x: number;
  y: number;
}

/** 原图此刻在查看器舞台上的位置与尺寸（CSS 像素）。 */
export interface Shown {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface CssRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 拖动起点与当前点（舞台上的 CSS 像素）围成的选区，换成原图像素：向外取整到整像素，
 * 超出原图的部分截掉。为空（没拖动、完全在图外）时为 null。
 */
export function cropFromDrag(a: Point, b: Point, shown: Shown, natural: Size, flipped = false): Region | null {
  // 先乘再除。整数边界先换成比例再乘回来会多出小数，向外取整就多框一个像素。
  const toImageX = (v: number) =>
    ((flipped ? shown.left + shown.width - v : v - shown.left) * natural.width) / shown.width;
  const toImageY = (v: number) => ((v - shown.top) * natural.height) / shown.height;
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const xs = [a.x, b.x].map(toImageX);
  const ys = [a.y, b.y].map(toImageY);
  const left = clamp(Math.floor(Math.min(...xs)), natural.width);
  const right = clamp(Math.ceil(Math.max(...xs)), natural.width);
  const top = clamp(Math.floor(Math.min(...ys)), natural.height);
  const bottom = clamp(Math.ceil(Math.max(...ys)), natural.height);
  if (a.x === b.x || a.y === b.y || right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** 当前舞台露出的原图像素，边界和手动框选一样向外取整。没有交集或已经是整图时不给新动作。 */
export function visibleRegion(viewport: Size, shown: Shown, natural: Size): Region | null {
  if (viewport.width <= 0 || viewport.height <= 0 || shown.width <= 0 || shown.height <= 0) return null;
  const part = cropFromDrag({ x: 0, y: 0 }, { x: viewport.width, y: viewport.height }, shown, natural);
  return part && (part.width < natural.width || part.height < natural.height) ? part : null;
}

/** 选区（原图像素）此刻在舞台上的位置（CSS 像素）。 */
export function cropOnScreen(crop: Region, shown: Shown, natural: Size, flipped = false): CssRect {
  const sx = shown.width / natural.width;
  const sy = shown.height / natural.height;
  return {
    x: flipped ? shown.left + (natural.width - crop.x - crop.width) * sx : shown.left + crop.x * sx,
    y: shown.top + crop.y * sy,
    width: crop.width * sx,
    height: crop.height * sy,
  };
}

/** 舞台上的矩形换成相对窗口客户区的物理像素（钉图以它为中心出现）。 */
export function toScreenRect(rect: CssRect, stage: { left: number; top: number }, dpr: number): ScreenRect {
  return {
    x: Math.round((stage.left + rect.x) * dpr),
    y: Math.round((stage.top + rect.y) * dpr),
    width: Math.max(1, Math.round(rect.width * dpr)),
    height: Math.max(1, Math.round(rect.height * dpr)),
  };
}

/** 框选模式下按快捷键或单点按钮生成居中默认选区（取当前可见区域的居中一半，无视口时取原图居中一半）。 */
export function defaultCropRegion(viewport: Size, shown: Shown, natural: Size, flipped = false, minSize = 4): Region {
  const base =
    viewport.width > 0 && viewport.height > 0 && shown.width > 0 && shown.height > 0
      ? (cropFromDrag({ x: 0, y: 0 }, { x: viewport.width, y: viewport.height }, shown, natural, flipped) ?? {
          x: 0,
          y: 0,
          width: natural.width,
          height: natural.height,
        })
      : { x: 0, y: 0, width: natural.width, height: natural.height };
  const width = Math.min(base.width, Math.max(Math.min(minSize, base.width), Math.round(base.width / 2)));
  const height = Math.min(base.height, Math.max(Math.min(minSize, base.height), Math.round(base.height / 2)));
  const x = base.x + Math.round((base.width - width) / 2);
  const y = base.y + Math.round((base.height - height) / 2);
  return { x, y, width, height };
}

/** 平移选区（原图像素），夹在原图边界内，宽高不变。 */
export function moveCropRegion(crop: Region, dx: number, dy: number, natural: Size): Region {
  if (dx === 0 && dy === 0) return crop;
  const x = Math.min(Math.max(0, crop.x + dx), Math.max(0, natural.width - crop.width));
  const y = Math.min(Math.max(0, crop.y + dy), Math.max(0, natural.height - crop.height));
  if (x === crop.x && y === crop.y) return crop;
  return { ...crop, x, y };
}

/** 调整选区宽高（原图像素），不小于 minSize 且不超出原图右／下边界。 */
export function resizeCropRegion(crop: Region, dw: number, dh: number, natural: Size, minSize = 4): Region {
  if (dw === 0 && dh === 0) return crop;
  const minW = Math.min(minSize, natural.width - crop.x);
  const minH = Math.min(minSize, natural.height - crop.y);
  const width = Math.min(natural.width - crop.x, Math.max(minW, crop.width + dw));
  const height = Math.min(natural.height - crop.y, Math.max(minH, crop.height + dh));
  if (width === crop.width && height === crop.height) return crop;
  return { ...crop, width, height };
}
