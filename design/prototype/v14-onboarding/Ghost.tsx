// “看演示”的那只手：一只指针自己走到目标上点一下，按键时旁边亮出键帽。
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { Keys } from "../../../src/ui/Keys";
import { instant, pause } from "./motion";

export type Point = { x: number; y: number };
export type Hand = {
  show: (from?: Point) => void;
  hide: () => void;
  move: (to: Point, ms?: number, onMove?: (at: Point) => void) => Promise<void>;
  press: () => Promise<void>;
  key: (name: string) => Promise<void>;
};

export const centreOf = (target: string, at: Point = { x: 0.5, y: 0.5 }): Point | null => {
  const box = document.querySelector(`[data-target="${target}"]`)?.getBoundingClientRect();
  return box ? { x: box.left + box.width * at.x, y: box.top + box.height * at.y } : null;
};

export const Ghost = forwardRef<Hand>(function Ghost(_, ref) {
  const arrow = useRef<HTMLDivElement>(null);
  const place = useRef<Point>({ x: innerWidth / 2, y: innerHeight * 0.72 });
  const [shown, setShown] = useState(false);
  const [down, setDown] = useState(false);
  const [cap, setCap] = useState<string | null>(null);
  const put = ({ x, y }: Point) => {
    place.current = { x, y };
    if (arrow.current) arrow.current.style.transform = `translate(${x}px, ${y}px)`;
  };
  useImperativeHandle(ref, () => ({
    show(from) {
      if (from) put(from);
      setShown(true);
    },
    hide() {
      setShown(false);
      setCap(null);
      setDown(false);
    },
    move: (to, ms = 620, onMove) =>
      new Promise((resolve) => {
        const from = place.current;
        if (instant()) {
          put(to);
          onMove?.(to);
          return resolve();
        }
        const started = performance.now();
        const bow = Math.min(40, Math.hypot(to.x - from.x, to.y - from.y) * 0.1);
        const tick = (now: number) => {
          const t = Math.min(1, (now - started) / ms);
          const e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
          const at = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e - (onMove ? 0 : Math.sin(e * Math.PI) * bow) };
          put(at);
          onMove?.(at);
          if (t < 1) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      }),
    async press() {
      setDown(true);
      await pause(130);
      setDown(false);
      await pause(90);
    },
    async key(name) {
      setCap(name);
      await pause(240);
      setDown(true);
      await pause(200);
      setDown(false);
      await pause(260);
      setCap(null);
    },
  }));
  return (
    <div ref={arrow} className="g-hand" data-shown={shown || undefined} data-down={down || undefined} aria-hidden="true"
      style={{ transform: `translate(${place.current.x}px, ${place.current.y}px)` }}>
      <svg viewBox="0 0 24 24" width="26" height="26">
        <path d="M4 2.5 19.5 14.2l-7 .9-3.9 6.3Z" />
      </svg>
      {cap && <Keys accelerator={cap} />}
    </div>
  );
});
