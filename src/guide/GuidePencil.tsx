import { useMemo } from "react";

// 教程唯一的指示：红铅笔圈住要点的地方，再画一道短箭头。只画不接收点按，画师点到的还是底下的真按钮。

export type Box = { x: number; y: number; w: number; h: number };
type Dot = readonly [number, number];

const wave = (seed: number) => (t: number) => Math.sin(t * 2.1 + seed) * 0.6 + Math.sin(t * 3.7 + seed * 1.7) * 0.4;
const spot = ([x, y]: Dot) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** 头尾错开的一圈；越扁的目标越像圆角方框。 */
function loop({ x, y, w, h }: Box, seed: number) {
  const small = Math.min(w, h);
  const pad = small < 30 ? 4 : small < 60 ? 7 : 9;
  const [a, b] = [w / 2 + pad, h / 2 + pad];
  const power = Math.max(w, h) > 90 ? 0.42 : 0.86;
  const jitter = wave(seed);
  const size = Math.min(4, 1.2 + Math.min(a, b) * 0.03);
  const bend = (v: number) => Math.sign(v) * Math.abs(v) ** power;
  const from = -2.2 + Math.sin(seed) * 0.25;
  const steps = 54;
  const dots = Array.from({ length: steps + 1 }, (_, i): Dot => {
    const t = from + (i / steps) * (Math.PI * 2 + 0.42);
    const out = jitter(t) * size + (i / steps) * 5 - 2;
    return [x + w / 2 + bend(Math.cos(t)) * (a + out), y + h / 2 + bend(Math.sin(t)) * (b + out)];
  });
  const curves = dots.slice(1, -1).map((dot, i) => {
    const next = dots[i + 2];
    return `Q${spot(dot)} ${spot([(dot[0] + next[0]) / 2, (dot[1] + next[1]) / 2])}`;
  });
  return `M${spot(dots[0])}${curves.join("")}`;
}

function arrow(from: Dot, to: Dot) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const mid: Dot = [(from[0] + to[0]) / 2 - dy * 0.18, (from[1] + to[1]) / 2 + dx * 0.18];
  const angle = Math.atan2(to[1] - mid[1], to[0] - mid[0]);
  const tip = (turn: number, size: number): Dot => [
    to[0] - Math.cos(angle + turn) * size,
    to[1] - Math.sin(angle + turn) * size,
  ];
  return {
    line: `M${spot(from)}Q${spot(mid)} ${spot(to)}`,
    head: `M${spot(tip(0.52, 12))}L${spot(to)}L${spot(tip(-0.46, 13))}`,
  };
}

type Side = "below" | "above" | "left" | "right";
/** 箭头从空着的那一侧指过来；圈的东西很大时不用箭头。 */
function pointer(ring: Box, width: number, height: number): { tail: Dot; tip: Dot; side: Side } | null {
  if (ring.w > 260 && ring.h > 200) return null;
  const [cx, cy] = [ring.x + ring.w / 2, ring.y + ring.h / 2];
  const [right, bottom] = [ring.x + ring.w, ring.y + ring.h];
  const [gap, reach] = [14, 48];
  const lean = cx > width / 2 ? -30 : 30;
  const ways: { tail: Dot; tip: Dot; side: Side }[] = [
    { tail: [cx + lean, bottom + gap + reach], tip: [cx + lean / 15, bottom + gap], side: "below" },
    { tail: [cx + lean, ring.y - gap - reach], tip: [cx + lean / 15, ring.y - gap], side: "above" },
    { tail: [ring.x - gap - reach, cy + 22], tip: [ring.x - gap, cy], side: "left" },
    { tail: [right + gap + reach, cy + 22], tip: [right + gap, cy], side: "right" },
  ];
  const free = ({ tail: [x, y] }: { tail: Dot }) => x > 90 && y > 30 && x < width - 90 && y < height - 40;
  const wide = ring.w > 220 && ring.h < 90;
  return [...(wide ? ways.slice(2) : ways), ...(wide ? ways.slice(0, 2) : [])].find(free) ?? null;
}

export function GuidePencil({ ring, label, seed }: { ring: Box; label: string | null; seed: number }) {
  const { x, y, w, h } = ring;
  const round = useMemo(() => loop({ x, y, w, h }, seed), [x, y, w, h, seed]);
  const ends = pointer(ring, innerWidth, innerHeight);
  const line = ends && arrow(ends.tail, ends.tip);
  return (
    <div className="guide-pencil" aria-hidden="true">
      <svg key={seed} width="100%" height="100%">
        <path className="guide-stroke is-ring" pathLength={1} d={round} />
        {line && <path className="guide-stroke is-line" pathLength={1} d={line.line} />}
        {line && <path className="guide-stroke is-head" pathLength={1} d={line.head} />}
      </svg>
      {ends && label && (
        <span className="guide-mark" data-side={ends.side} style={{ left: ends.tail[0], top: ends.tail[1] }}>
          {label}
        </span>
      )}
    </div>
  );
}
