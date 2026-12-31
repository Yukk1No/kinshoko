import { visible } from "./visible";
import type { Box, Layout } from "./layout";

export type Direction = "up" | "down" | "left" | "right";

const EPS = 1e-3;
const overlaps = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 - EPS && b0 < a1 - EPS;
const inTray = (tray: Box | null, b: Box) => tray !== null && b.y >= tray.y - EPS && b.y + b.h <= tray.y + tray.h + EPS;
const better = (d: number, g: number, c: number, bd: number, bg: number, bc: number) =>
  d < bd - EPS || (Math.abs(d - bd) <= EPS && (g < bg - EPS || (Math.abs(g - bg) <= EPS && c < bc - EPS)));

/**
 * Find the visual neighbour in the given arrow direction, respecting tray row boundaries and column adjacency.
 */
export function neighbour(layout: Layout, from: number, dir: Direction): number {
  const a = layout.boxes[from];
  if (!a) return from;
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  const trayBox = layout.breakKind === "tray" ? layout.breakBox : null;
  if (dir === "up" || dir === "down") {
    const down = dir === "down";
    const verticalGap = (b: Box) => (down ? b.y - (a.y + a.h) : a.y - (b.y + b.h));
    const byX = new Map<number, { w: number; i: number; gap: number }[]>();
    for (let i = 0; i < layout.boxes.length; i++) {
      if (i === from) continue;
      const b = layout.boxes[i];
      if (!overlaps(a.x, a.x + a.w, b.x, b.x + b.w)) continue;
      if (!(down ? b.y >= a.y + a.h - 1 : b.y + b.h <= a.y + 1)) continue;
      const gap = verticalGap(b);
      const list = byX.get(b.x);
      const slot = list?.find((entry) => entry.w === b.w);
      if (!slot) {
        const entry = { w: b.w, i, gap };
        if (list) list.push(entry);
        else byX.set(b.x, [entry]);
      } else if (gap < slot.gap) {
        slot.i = i;
        slot.gap = gap;
      }
    }
    const pool: number[] = [];
    for (const list of byX.values()) for (const entry of list) pool.push(entry.i);
    if (!pool.length) return from;
    const nearestRow = (indices: number[]) => {
      let minGap = Infinity;
      for (const i of indices) minGap = Math.min(minGap, verticalGap(layout.boxes[i]));
      return indices.filter((i) => verticalGap(layout.boxes[i]) <= minGap + 1);
    };
    const trayPool = trayBox ? pool.filter((i) => inTray(trayBox, layout.boxes[i])) : [];
    let candidates: number[];
    if (inTray(trayBox, a) && trayPool.length) {
      candidates = nearestRow(trayPool);
    } else {
      const frontier = pool.filter((i) => {
        const b = layout.boxes[i];
        return !pool.some((j) => {
          if (j === i) return false;
          const c = layout.boxes[j];
          if (!overlaps(b.x, b.x + b.w, c.x, c.x + c.w)) return false;
          return down ? c.y + c.h <= b.y + 1 : c.y >= b.y + b.h - 1;
        });
      });
      candidates =
        trayBox && frontier.length && frontier.every((i) => inTray(trayBox, layout.boxes[i]))
          ? nearestRow(frontier)
          : frontier;
    }
    let best = from;
    let bestDist = Infinity;
    let bestGap = Infinity;
    let bestCenter = Infinity;
    for (const i of candidates) {
      const b = layout.boxes[i];
      const dist = Math.max(b.x - ax, 0, ax - (b.x + b.w));
      const gap = verticalGap(b);
      const center = Math.abs(b.x + b.w / 2 - ax);
      if (better(dist, gap, center, bestDist, bestGap, bestCenter)) {
        best = i;
        bestDist = dist;
        bestGap = gap;
        bestCenter = center;
      }
    }
    return best;
  }

  const right = dir === "right";
  const ahead = (b: Box) => (right ? b.x >= a.x + a.w - 1 : b.x + b.w <= a.x + 1);
  const pool = visible(layout, a.y, a.y + a.h).filter((i) => {
    const b = layout.boxes[i];
    return i !== from && ahead(b) && overlaps(a.y, a.y + a.h, b.y, b.y + b.h);
  });
  if (!pool.length) {
    for (let i = 0; i < layout.boxes.length; i++) {
      if (i !== from && ahead(layout.boxes[i])) pool.push(i);
    }
  }
  if (!pool.length) return from;
  let stop = right ? Infinity : -Infinity;
  for (const i of pool) {
    const b = layout.boxes[i];
    stop = right ? Math.min(stop, b.x + b.w) : Math.max(stop, b.x);
  }
  let best = from;
  let bestDist = Infinity;
  let bestGap = Infinity;
  let bestCenter = Infinity;
  for (const i of pool) {
    const b = layout.boxes[i];
    if (right ? b.x >= stop - EPS : b.x + b.w <= stop + EPS) continue;
    const dist = Math.max(b.y - ay, 0, ay - (b.y + b.h));
    const gap = right ? b.x - (a.x + a.w) : a.x - (b.x + b.w);
    const center = Math.abs(b.y + b.h / 2 - ay);
    if (better(dist, gap, center, bestDist, bestGap, bestCenter)) {
      best = i;
      bestDist = dist;
      bestGap = gap;
      bestCenter = center;
    }
  }
  return best;
}
