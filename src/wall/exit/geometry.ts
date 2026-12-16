// Peel 离场动效的几何、连续圆角、尺寸系数与脱离运动学解析计算（#181）。
import { PEEL_RELEASE_MS, type ExitTriggerHint } from "./types";

export const PEEL_BEND_RADIUS = 20;
export const PEEL_LARGE_RADIUS = 420;
export const PEEL_BEND_START = 1.3;
export const PEEL_BEND_END = 1.8;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 尺寸缩放系数：相对 432×130 基准面积，夹在 [0.6, 1.4]。 */
export function peelScale(width: number, height: number): number {
  if (width <= 0 || height <= 0) return 1;
  return clamp(Math.sqrt((width * height) / (432 * 130)), 0.6, 1.4);
}

/**
 * 解析计算后的 `corner-shape`：
 * 按 CSS Borders 4 规范，`superellipse(K)` 对应曲线 `|x|^n + |y|^n = 1`，其中 `n = 2^K`。
 * 例：`superellipse(1.25)` → `n = 2^1.25 ≈ 2.3784`；普通圆角 / 不支持时为 `n = 2`。
 */
export function parseCornerExponent(cornerShape: string | null | undefined): number {
  if (!cornerShape) return 2;
  const match = /superellipse\(\s*([+-]?\d*\.?\d+)\s*\)/i.exec(cornerShape);
  if (!match) return 2;
  const k = Number(match[1]);
  if (!Number.isFinite(k) || k <= 0) return 2;
  return clamp(2 ** k, 1.05, 8);
}

/** 解析计算后的 `border-radius`（px）并按卡片短边一半夹紧。 */
export function parseBorderRadius(raw: string | null | undefined, width: number, height: number): number {
  const maxR = Math.max(0, Math.min(width, height) / 2);
  if (!raw) return 0;
  const first = Number.parseFloat(raw);
  return Number.isFinite(first) && first > 0 ? clamp(first, 0, maxR) : 0;
}

/**
 * 在 2D Canvas 上追踪精确圆角或连续圆角（`|x|^n + |y|^n = 1`）闭合路径。
 */
export function traceCornerPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  exponent: number,
): void {
  const r = clamp(radius, 0, Math.min(w, h) / 2);
  ctx.beginPath();
  if (r <= 0.01) {
    ctx.rect(x, y, w, h);
    ctx.closePath();
    return;
  }
  const power = 2 / exponent;
  const steps = 12;
  // 顺时针追踪四个角：右上、右下、左下、左上。
  const corners: readonly { cx: number; cy: number; sx: number; sy: number; from: number; to: number }[] = [
    { cx: x + w - r, cy: y + r, sx: 1, sy: -1, from: Math.PI / 2, to: 0 },
    { cx: x + w - r, cy: y + h - r, sx: 1, sy: 1, from: 0, to: Math.PI / 2 },
    { cx: x + r, cy: y + h - r, sx: -1, sy: 1, from: Math.PI / 2, to: 0 },
    { cx: x + r, cy: y + r, sx: -1, sy: -1, from: 0, to: Math.PI / 2 },
  ];
  let started = false;
  for (const c of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = c.from + ((c.to - c.from) * i) / steps;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const px = c.cx + c.sx * r * Math.abs(ca) ** power;
      const py = c.cy + c.sy * r * Math.abs(sa) ** power;
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
  }
  ctx.closePath();
}

export type PeelDirection = {
  /** 单位推进向量（从起撕角指向对角固定端）。 */
  dx: number;
  dy: number;
  /** 卡片四角在 dir 上的最小投影（起撕角）。 */
  sMin: number;
  /** 折线跨越整张卡片（含模切边外缘）的总跨度 reach。 */
  reach: number;
  /** 是否镜像为左上角起撕（+1 表示顺时针，-1 表示逆时针）。 */
  spinSign: 1 | -1;
};

const BASE_LEN = Math.hypot(0.55, 1);
const DEFAULT_DX = -0.55 / BASE_LEN;
const DEFAULT_DY = 1 / BASE_LEN;

/**
 * 选择起撕方向：默认右上角起撕 `normalize(-0.55, 1)`；
 * 左侧控制触发或卡片靠近左边界导致飞边容易出屏时，镜像为左上角起撕 `normalize(0.55, 1)`。
 */
export function choosePeelDirection(
  card: { x: number; y: number; width: number; height: number },
  hostWidth: number,
  trigger?: ExitTriggerHint | null,
): PeelDirection {
  const leftMargin = card.x;
  const rightMargin = Math.max(0, hostWidth - (card.x + card.width));
  const nearLeftEdge = hostWidth > 0 && leftMargin < card.width * 0.45 && rightMargin > leftMargin;
  const leftTrigger =
    trigger?.side === "left" ||
    (trigger?.x !== undefined && trigger.x < card.x + card.width * 0.35 && rightMargin >= leftMargin);
  const mirror = nearLeftEdge || leftTrigger;

  const dx = mirror ? -DEFAULT_DX : DEFAULT_DX;
  const dy = DEFAULT_DY;
  const corners: readonly [number, number][] = [
    [0, 0],
    [card.width, 0],
    [0, card.height],
    [card.width, card.height],
  ];
  let sMin = Infinity;
  let sMax = -Infinity;
  for (const [cx, cy] of corners) {
    const s = cx * dx + cy * dy;
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
  }
  return {
    dx,
    dy,
    sMin,
    reach: Math.max(1, sMax - sMin),
    spinSign: mirror ? 1 : -1,
  };
}

/** 折线推进位置：`reach * p^2 * (1.6 - 0.6 * p)`，其中 `p = clamp(t / 0.62, 0, 1)`。 */
export function peelLineAt(reach: number, tSec: number): number {
  const p = clamp(tSec / (PEEL_RELEASE_MS / 1000), 0, 1);
  return reach * p * p * (1.6 - 0.6 * p);
}

/** 弯折角：`1.3 → 1.8 rad`。 */
export function peelBendAt(tSec: number): number {
  const p = clamp(tSec / (PEEL_RELEASE_MS / 1000), 0, 1);
  return PEEL_BEND_START + (PEEL_BEND_END - PEEL_BEND_START) * p;
}

/** 与 WebGL2 顶点着色器严格一致的圆柱 + 420px 同切线大弧保弧长变形公式。 */
export function deformPeelPoint(
  lx: number,
  ly: number,
  dx: number,
  dy: number,
  sMin: number,
  line: number,
  bend: number,
): { x: number; y: number; z: number; alpha: number } {
  const u = lx * dx + ly * dy - sMin;
  if (u >= line) return { x: lx, y: ly, z: 0, alpha: 0 };
  const e = line - u;
  const r = PEEL_BEND_RADIUS;
  const R = PEEL_LARGE_RADIUS;
  const arc = r * bend;
  let along: number;
  let z: number;
  let alpha: number;
  if (e <= arc) {
    alpha = e / r;
    along = line - r * Math.sin(alpha);
    z = r * (1 - Math.cos(alpha));
  } else {
    const rem = e - arc;
    const phi = rem / R;
    alpha = bend + phi;
    const along0 = line - r * Math.sin(bend);
    const z0 = r * (1 - Math.cos(bend));
    along = along0 + R * (Math.sin(bend) - Math.sin(alpha));
    z = z0 + R * (Math.cos(bend) - Math.cos(alpha));
  }
  const delta = along - u;
  return { x: lx + dx * delta, y: ly + dy * delta, z, alpha };
}

export type ReleaseKinematics = {
  centroidX: number;
  centroidY: number;
  centroidZ: number;
  vx: number;
  vy: number;
  vz: number;
};

/**
 * 解析计算脱离瞬间（t = 0.62s）前最后数毫秒的质心位置与速度 `v = (vx, vy, vz)`，
 * 确保飞离阶段的空气阻力位移完全不受帧率波动影响。
 */
export function computeReleaseKinematics(width: number, height: number, dir: PeelDirection): ReleaseKinematics {
  const tEnd = PEEL_RELEASE_MS / 1000;
  const dt = 0.016;
  const tPrev = tEnd - dt;

  const sampleCentroid = (tSec: number) => {
    const line = peelLineAt(dir.reach, tSec);
    const bend = peelBendAt(tSec);
    let sx = 0;
    let sy = 0;
    let sz = 0;
    const grid = 5;
    let count = 0;
    for (let iy = 0; iy < grid; iy++) {
      const ly = ((iy + 0.5) / grid) * height;
      for (let ix = 0; ix < grid; ix++) {
        const lx = ((ix + 0.5) / grid) * width;
        const p = deformPeelPoint(lx, ly, dir.dx, dir.dy, dir.sMin, line, bend);
        sx += p.x;
        sy += p.y;
        sz += p.z;
        count++;
      }
    }
    return { x: sx / count, y: sy / count, z: sz / count };
  };

  const prev = sampleCentroid(tPrev);
  const end = sampleCentroid(tEnd);
  return {
    centroidX: end.x,
    centroidY: end.y,
    centroidZ: end.z,
    vx: (end.x - prev.x) / dt,
    vy: (end.y - prev.y) / dt,
    vz: (end.z - prev.z) / dt,
  };
}
