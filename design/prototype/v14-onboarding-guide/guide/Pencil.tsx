// 教程只用一种指示：红铅笔。圈住要点的地方，从卡片画一道箭头过去。线条每次画都略有不同，像改稿时随手圈的。
import { useMemo } from "react";
import { barBox } from "../host/ui";

export type Rect = { x: number; y: number; w: number; h: number };
const wave = (seed: number) => (t: number) => Math.sin(t * 2.1 + seed) * 0.6 + Math.sin(t * 3.7 + seed * 1.7) * 0.4;
const smooth = (points: [number, number][]) => {
  let path = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    path += `Q${x.toFixed(1)} ${y.toFixed(1)} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)}`;
  }
  return path;
};
/** 一圈多一点、头尾错开的手绘圈；越扁的目标越像圆角方框。 */
export function loop({ x, y, w, h }: Rect, seed: number) {
  // 挨得很近的小目标圈得紧一点，不压到旁边的名字。
  const pad = Math.min(w, h) < 30 ? 3 : Math.min(w, h) < 60 ? 7 : 9;
  const a = w / 2 + pad;
  const b = h / 2 + pad;
  const power = Math.max(w, h) > 90 ? 0.42 : 0.86;
  const jitter = wave(seed);
  const size = Math.min(4, 1.2 + Math.min(a, b) * 0.03);
  const points: [number, number][] = [];
  const steps = 54;
  const from = -2.2 + Math.sin(seed) * 0.25;
  for (let i = 0; i <= steps; i++) {
    const t = from + (i / steps) * (Math.PI * 2 + 0.42);
    const bend = (v: number) => Math.sign(v) * Math.abs(v) ** power;
    const out = jitter(t) * size + (i / steps) * 5 - 2;
    points.push([x + w / 2 + bend(Math.cos(t)) * (a + out), y + h / 2 + bend(Math.sin(t)) * (b + out)]);
  }
  return smooth(points);
}
function arrow(from: [number, number], to: [number, number], seed: number) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.hypot(dx, dy) || 1;
  const side = Math.sin(seed * 3) > 0 ? 1 : -1;
  const mid = [(from[0] + to[0]) / 2 - (dy / length) * length * 0.18 * side, (from[1] + to[1]) / 2 + (dx / length) * length * 0.18 * side];
  const angle = Math.atan2(to[1] - mid[1], to[0] - mid[0]);
  const tip = (turn: number, size: number) => `${(to[0] - Math.cos(angle + turn) * size).toFixed(1)} ${(to[1] - Math.sin(angle + turn) * size).toFixed(1)}`;
  return {
    line: `M${from[0]} ${from[1]}Q${mid[0].toFixed(1)} ${mid[1].toFixed(1)} ${to[0]} ${to[1]}`,
    head: `M${tip(0.52, 12)}L${to[0]} ${to[1]}L${tip(-0.46, 13)}`,
  };
}

/** 短箭头从屏幕空的那一侧指过来，长度固定，不压在教程条上；圈的东西很大时不用箭头。 */
function pointer(ring: Rect): [[number, number], [number, number]] | null {
  if (ring.w > 260 && ring.h > 200) return null;
  const inBar = barBox();
  if (ring.x >= inBar.x && ring.x + ring.w <= inBar.x + inBar.w && ring.y >= inBar.y && ring.y + ring.h <= inBar.y + inBar.h) return null;
  const mid: [number, number] = [ring.x + ring.w / 2, ring.y + ring.h / 2];
  const gap = 16;
  const reach = 62;
  const right = ring.x + ring.w;
  const below = ring.y + ring.h;
  const bar = barBox();
  const free = (x: number, y: number) =>
    x > 12 && y > 12 && x < innerWidth - 12 && y < innerHeight - 12 && !(x > bar.x - 14 && x < bar.x + bar.w + 14 && y > bar.y - 14 && y < bar.y + bar.h + 14);
  const down: [[number, number], [number, number]] = [[mid[0] + 34, below + gap + reach], [mid[0] + 2, below + gap]];
  const up: typeof down = [[mid[0] - 34, ring.y - gap - reach], [mid[0] - 2, ring.y - gap]];
  const left: typeof down = [[ring.x - gap - reach, mid[1] + 26], [ring.x - gap, mid[1]]];
  const side: typeof down = [[right + gap + reach, mid[1] + 26], [right + gap, mid[1]]];
  // 正上方是教程条时，从右上方指过来。
  const aslant: typeof down = [[right + 30, ring.y - gap - reach], [mid[0] + 8, ring.y - gap]];
  const order = ring.w > 220 && ring.h < 90 ? [left, side, down, up] : [down, up, aslant, left, side];
  return order.find(([tail]) => free(...tail)) ?? null;
}

/** 箭头的尾巴在哪里、在目标的哪一边：短话写在那里。 */
export function tailOf(ring: Rect): { x: number; y: number; side: "below" | "above" | "left" | "right" } | null {
  const ends = pointer(ring);
  if (!ends) return null;
  const [[x, y]] = ends;
  return { x, y, side: y > ring.y + ring.h + 40 ? "below" : y < ring.y - 40 ? "above" : x < ring.x ? "left" : "right" };
}

export function Pencil({ ring, seed, over }: { ring: Rect | null; seed: number; over?: boolean }) {
  const key = ring && [ring.x, ring.y, ring.w, ring.h].map(Math.round).join();
  // biome-ignore lint: 只随目标的位置和这一笔的种子重画
  const round = useMemo(() => ring && loop(ring, seed), [key, seed]);
  if (!ring || !round) return null;
  const ends = pointer(ring);
  const point = ends && arrow(...ends, 1);
  return (
    <svg className="g-pencil" data-over={over || undefined} data-nosnap="" aria-hidden="true">
      <filter id="g-grain" x="-10%" y="-10%" width="120%" height="120%">
        <feTurbulence type="fractalNoise" baseFrequency="0.22" numOctaves="3" seed="4" result="noise" />
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.8" />
      </filter>
      <g filter="url(#g-grain)" key={seed}>
        <path className="g-stroke is-ring" pathLength={1} d={round} />
        {point && <path className="g-stroke is-line" pathLength={1} d={point.line} />}
        {point && <path className="g-stroke is-head" pathLength={1} d={point.head} />}
      </g>
    </svg>
  );
}
