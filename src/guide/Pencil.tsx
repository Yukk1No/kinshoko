// 教程在主窗口里只用一种指示：红铅笔。圈住要点的地方，从空的一侧画一道短箭头过去，像改稿时随手圈的。
import { useId, useMemo } from "react";

export type Box = { x: number; y: number; w: number; h: number };
type Point = [number, number];

const wave = (seed: number) => (t: number) => Math.sin(t * 2.1 + seed) * 0.6 + Math.sin(t * 3.7 + seed * 1.7) * 0.4;
const at = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;
function smooth(points: Point[]) {
  let path = `M${at(points[0])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    path += `Q${at([x, y])} ${at([(x + nx) / 2, (y + ny) / 2])}`;
  }
  return path;
}

/** 一圈多一点、头尾错开的手绘圈；越扁的目标越像圆角方框。 */
function loop({ x, y, w, h }: Box, seed: number) {
  // 小目标圈得紧一点，不压到旁边的东西。
  const pad = Math.min(w, h) < 30 ? 3 : Math.min(w, h) < 60 ? 7 : 9;
  const a = w / 2 + pad;
  const b = h / 2 + pad;
  const power = Math.max(w, h) > 90 ? 0.42 : 0.86;
  const jitter = wave(seed);
  const size = Math.min(4, 1.2 + Math.min(a, b) * 0.03);
  const points: Point[] = [];
  const steps = 54;
  const from = -2.2 + Math.sin(seed) * 0.25;
  const bend = (v: number) => Math.sign(v) * Math.abs(v) ** power;
  for (let i = 0; i <= steps; i++) {
    const t = from + (i / steps) * (Math.PI * 2 + 0.42);
    const out = jitter(t) * size + (i / steps) * 5 - 2;
    points.push([x + w / 2 + bend(Math.cos(t)) * (a + out), y + h / 2 + bend(Math.sin(t)) * (b + out)]);
  }
  return smooth(points);
}

function arrow(from: Point, to: Point) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const mid: Point = [(from[0] + to[0]) / 2 - dy * 0.18, (from[1] + to[1]) / 2 + dx * 0.18];
  const angle = Math.atan2(to[1] - mid[1], to[0] - mid[0]);
  const tip = (turn: number, size: number): Point => [
    to[0] - Math.cos(angle + turn) * size,
    to[1] - Math.sin(angle + turn) * size,
  ];
  return { line: `M${at(from)}Q${at(mid)} ${at(to)}`, head: `M${at(tip(0.52, 12))}L${at(to)}L${at(tip(-0.46, 13))}` };
}

const GAP = 16;
const REACH = 58;
type Side = "below" | "above" | "left" | "right";
/** 箭头从哪一侧来：窗口里放得下的第一侧；圈的是一整张大图时不用箭头。 */
function pointer(ring: Box): { side: Side; tail: Point; head: Point } | null {
  if (ring.w > 260 && ring.h > 200) return null;
  const [cx, cy] = [ring.x + ring.w / 2, ring.y + ring.h / 2];
  const right = ring.x + ring.w;
  const below = ring.y + ring.h;
  const lean = cx > window.innerWidth / 2 ? -34 : 34;
  const sides: Record<Side, { side: Side; tail: Point; head: Point }> = {
    below: { side: "below", tail: [cx + lean, below + GAP + REACH], head: [cx + lean / 16, below + GAP] },
    above: { side: "above", tail: [cx + lean, ring.y - GAP - REACH], head: [cx + lean / 16, ring.y - GAP] },
    left: { side: "left", tail: [ring.x - GAP - REACH, cy + 26], head: [ring.x - GAP, cy] },
    right: { side: "right", tail: [right + GAP + REACH, cy + 26], head: [right + GAP, cy] },
  };
  const order: Side[] =
    ring.w > 160 && ring.w > ring.h * 3.5 ? ["left", "right", "below", "above"] : ["below", "above", "left", "right"];
  const fits = ([x, y]: Point) => x > 12 && y > 12 && x < window.innerWidth - 12 && y < window.innerHeight - 12;
  return order.map((side) => sides[side]).find((one) => fits(one.tail)) ?? null;
}

/** 教程卡就在旁边时，箭头从卡片边上画过去；离得远了就用上面那种短箭头。 */
function fromCard(ring: Box, card: Box): { tail: Point; head: Point } | null {
  const hold = (value: number, from: number, to: number) => Math.max(from, Math.min(value, Math.max(from, to)));
  const [cx, cy] = [ring.x + ring.w / 2, ring.y + ring.h / 2];
  const beside = card.y < ring.y + ring.h && ring.y < card.y + card.h;
  const tail: Point = beside
    ? [card.x > cx ? card.x - 3 : card.x + card.w + 3, hold(cy + 12, card.y + 20, card.y + card.h - 20)]
    : [hold(cx, card.x + 28, card.x + card.w - 28), card.y > cy ? card.y - 3 : card.y + card.h + 3];
  const head: Point = beside
    ? [card.x > cx ? ring.x + ring.w + GAP : ring.x - GAP, hold(tail[1], ring.y + 4, ring.y + ring.h - 4)]
    : [hold(tail[0], ring.x + 6, ring.x + ring.w - 6), card.y > cy ? ring.y + ring.h + GAP : ring.y - GAP];
  const length = Math.hypot(head[0] - tail[0], head[1] - tail[1]);
  return length > 14 && length < 150 ? { tail, head } : null;
}

/** 写在箭头尾巴旁边的短句。 */
function tagPlace({ side, tail: [x, y] }: { side: Side; tail: Point }) {
  const inset = window.innerWidth - x;
  const leftward = side === "left" || (side !== "right" && x > window.innerWidth / 2);
  return {
    ...(leftward
      ? { right: side === "left" ? inset + 8 : Math.max(12, inset - 24) }
      : { left: side === "right" ? x + 8 : Math.max(12, x - 24) }),
    ...(side === "above" ? { bottom: window.innerHeight - y + 6 } : { top: side === "below" ? y + 4 : y - 14 }),
  };
}

export function Pencil({ ring, seed, tag, card }: { ring: Box; seed: number; tag?: string; card?: Box | null }) {
  const grain = useId();
  const { x, y, w, h } = ring;
  const round = useMemo(() => loop({ x, y, w, h }, seed), [x, y, w, h, seed]);
  const ends = pointer(ring);
  const line = (card && fromCard(ring, card)) ?? ends;
  const point = line && arrow(line.tail, line.head);
  return (
    <>
      <svg className="guide-pencil" aria-hidden="true">
        <filter id={grain} x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.22" numOctaves="3" seed="4" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.8" />
        </filter>
        <g filter={`url(#${grain})`} key={seed}>
          <path className="guide-stroke is-ring" pathLength={1} d={round} />
          {point && <path className="guide-stroke is-line" pathLength={1} d={point.line} />}
          {point && <path className="guide-stroke is-head" pathLength={1} d={point.head} />}
        </g>
      </svg>
      {tag && ends && (
        <p className="guide-tag" style={tagPlace(ends)}>
          {tag}
        </p>
      )}
    </>
  );
}
