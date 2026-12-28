// #27, #176, #737: keep live geometry reads separate from painting, including when a flight reverses.
import { useCallback, useRef, useState, type RefObject } from "react";
import { clamp, ease } from "./sealbook";

type Pose = { x: number; y: number; s: number; rot: number };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const overshoot = ease.back(1.9);
const bookPose = (book: DOMRect, w: number, h: number, rot: number): Pose => ({
  x: book.left + (book.width - w) / 2,
  y: book.top + (book.height - h) / 2,
  s: clamp(28 / Math.max(w, h), 0.02, 1),
  rot,
});

export type FxSource = { id: string; src: string; rect: DOMRect };
export type FxArrival = {
  id: string;
  src: string;
  w: number;
  h: number;
  target: () => DOMRect | null;
  reveal?: () => void;
};
export type FxReport = { kind: "seal" | "release"; ms: number; frames: number; worstFrame: number; ghosts: number };

/** Timings in ms at normal speed; `slow` stretches them for frame-by-frame checks. */
export const SEAL = { obscure: 240, flyAt: 260, stagger: 30, fly: 520, fade: 140 };
export const RELEASE = { burstAt: 120, flyAt: 150, stagger: 55, fly: 760, clearAt: 260, clear: 420 };
export const MAX_GHOSTS = 40;
/**
 * 封印、释放时墙上其余卡片滑到新位置的曲线（图片墙与订阅墙共用）。封印在卡片起飞离开墙时才重排，
 * 所以晚 `SEAL.flyAt + 20`；释放在作品回到墙上时就开始。
 */
export const SAFE_REFLOW = {
  seal: {
    delay: SEAL.flyAt + 20,
    duration: 620,
    easing: "cubic-bezier(0.65, 0, 0.35, 1)",
    fill: "backwards",
    expiresIn: 1500,
  },
  release: { delay: 40, duration: 680, easing: "cubic-bezier(0.65, 0, 0.35, 1)", fill: "backwards", expiresIn: 1500 },
} as const;

// The same index serves both walls. Rebuild only if virtualization replaced a target, never per flight per frame.
export function visibleTargets(
  root: HTMLElement | null | undefined,
  selector: string,
  key: string,
  image: string,
  ids?: ReadonlySet<string>,
) {
  const targets: (FxSource & FxArrival)[] = [];
  if (!root) return targets;
  const view = root.getBoundingClientRect();
  const nodes = new Map<string, HTMLElement>();
  const index = () => {
    nodes.clear();
    for (const node of root.querySelectorAll<HTMLElement>(selector)) {
      const id = node.dataset[key];
      if (id && (!ids || ids.has(id)) && !nodes.has(id)) nodes.set(id, node);
    }
  };
  index();
  for (const [id, node] of nodes) {
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom < view.top || rect.top > view.bottom) continue;
    if (rect.right < view.left || rect.left > view.right) continue;
    const img = node.querySelector<HTMLImageElement>(image);
    if (!img) continue;
    targets.push({
      id,
      src: img.currentSrc || img.src,
      rect,
      w: rect.width,
      h: rect.height,
      target() {
        const current = nodes.get(id);
        if (current && (!root.contains(current) || current.dataset[key] !== id || !current.matches(selector))) index();
        const r = nodes.get(id)?.getBoundingClientRect();
        return r?.width && r.height ? r : null;
      },
      reveal() {
        // Only the library has to show its card in the exact landing frame. The feed owns its privacy mask.
        const el = nodes.get(id);
        if (ids && el?.dataset[key] === id) el.classList.remove("is-arriving");
      },
    });
    if (targets.length === MAX_GHOSTS) break;
  }
  return targets;
}

const NONE: ReadonlySet<string> = new Set();
export const sealBook = () => document.querySelector(".seal-book")?.getBoundingClientRect();

/** A hidden wall loses its portal. Cancel pending landings with it, even if the wall stays mounted. */
export function useSealLayer(due?: RefObject<number>) {
  const fx = useRef<SealFx | null>(null);
  const [arriving, setArriving] = useState(NONE);
  const reset = () => setArriving(NONE);
  const fxHost = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host) return;
      const layer = new SealFx(host);
      fx.current = layer;
      return () => {
        if (due) due.current = 0;
        fx.current = null;
        layer.clear();
        host.replaceChildren();
      };
    },
    [due],
  );
  const release = useCallback((layer: SealFx, targets: ReturnType<typeof visibleTargets>, book: DOMRect) => {
    if (!targets.length) return;
    const remaining = new Set(targets.map((t) => t.id));
    setArriving(new Set(remaining));
    layer.release(targets, book, (id) => {
      remaining.delete(id);
      setArriving(remaining.size ? new Set(remaining) : NONE);
    });
  }, []);
  return { fx, fxHost, arriving, reset, release };
}

class Ghost {
  readonly el = document.createElement("div");
  private img = document.createElement("img");
  private wash = document.createElement("div");
  blur = 0;
  tint = 0;
  opacity = 1;
  start = 0;
  target?: FxArrival["target"];
  rect: DOMRect | null = null;
  land?: () => void;
  step!: (ms: number) => boolean;

  constructor(
    readonly id: string,
    src: string,
    readonly w: number,
    readonly h: number,
    readonly pose: Pose,
  ) {
    this.el.className = "fx-ghost";
    this.el.style.width = `${w}px`;
    this.el.style.height = `${h}px`;
    this.img.src = src;
    this.img.alt = "";
    this.img.decoding = "async";
    this.wash.className = "fx-wash";
    this.el.append(this.img, this.wash);
    this.move(pose, pose, 1);
  }

  move(from: Pose, to: Pose, t: number, scale = t) {
    const p = this.pose;
    p.x = mix(from.x, to.x, t);
    p.y = mix(from.y, to.y, t);
    p.s = mix(from.s, to.s, scale);
    p.rot = mix(from.rot, to.rot, t);
    this.el.style.transform = `translate(${p.x}px, ${p.y}px) rotate(${p.rot}deg) scale(${p.s})`;
  }

  shade(blur: number, tint: number, opacity: number) {
    if (this.blur !== blur) this.img.style.filter = blur > 0.05 ? `blur(${blur}px) saturate(${1 - blur / 28})` : "";
    if (this.tint !== tint) this.wash.style.opacity = String(tint);
    if (this.opacity !== opacity) this.el.style.opacity = String(opacity);
    this.blur = blur;
    this.tint = tint;
    this.opacity = opacity;
  }
}

export class SealFx {
  slow = 1;
  onReport?: (r: FxReport) => void;
  private ghosts = new Map<string, Ghost>();
  private raf = 0;
  private run?: FxReport & { start: number; last: number };
  private burst = document.createElement("div");
  private flash?: Animation;
  private batch = document.createDocumentFragment();

  constructor(private host: HTMLElement) {
    this.burst.className = "fx-burst";
    host.append(this.burst);
  }

  get releasing() {
    for (const g of this.ghosts.values()) if (g.land) return true;
    return false;
  }
  get active() {
    return !!this.ghosts.size;
  }

  seal(sources: FxSource[], book: DOMRect) {
    const now = this.begin("seal");
    this.flash?.cancel();
    this.flash = undefined;
    for (const { id, src, rect } of sources) {
      if (this.ghosts.size >= MAX_GHOSTS) break;
      if (this.ghosts.has(id)) continue;
      this.add(new Ghost(id, src, rect.width, rect.height, { x: rect.left, y: rect.top, s: 1, rot: 0 }));
    }
    this.host.append(this.batch);
    let k = 0;
    for (const g of this.ghosts.values()) {
      const turning = !!g.step;
      const at = turning ? 40 + k * 20 : SEAL.flyAt + k * SEAL.stagger;
      const duration = turning ? SEAL.fly - 80 : SEAL.fly;
      const to = bookPose(book, g.w, g.h, k++ % 2 ? 14 : -14);
      const from = { ...g.pose };
      const lift = { ...from, s: turning ? from.s : 0.94 };
      const { blur, tint, opacity } = g;
      g.target = g.land = undefined;
      g.start = now;
      g.step = (ms) => {
        const t = clamp((ms - at) / duration);
        if (ms >= at) g.move(lift, to, ease.inC(t));
        else if (!turning && g.pose.s !== lift.s) g.move(from, lift, ease.outC(clamp(ms / 220)));
        const obscure = turning ? 200 : SEAL.obscure;
        g.shade(
          mix(blur, 14, ease.outC(clamp(ms / obscure))),
          mix(tint, 0.92, ease.outC(clamp(ms / (turning ? 200 : obscure - 20)))),
          mix(opacity, 1, clamp(ms / 60)) * clamp((at + duration - ms) / SEAL.fade),
        );
        return t >= 1;
      };
    }
  }

  release(arrivals: FxArrival[], book: DOMRect, onLand: (id: string) => void) {
    const now = this.begin("release");
    this.burst.style.left = `${book.left + book.width / 2 - 20}px`;
    this.burst.style.top = `${book.top + book.height / 2 - 20}px`;
    this.flash?.cancel();
    this.flash = this.burst.animate(
      { transform: ["scale(1)", "scale(9)"], opacity: [0.75, 0] },
      {
        duration: 620 * this.slow,
        delay: RELEASE.burstAt * this.slow,
        easing: "cubic-bezier(.2,.8,.2,1)",
        fill: "both",
      },
    );
    arrivals.slice(0, MAX_GHOSTS).forEach(({ id, src, w, h, target, reveal }, k) => {
      const existing = this.ghosts.get(id);
      const g = existing ?? new Ghost(id, src, w, h, bookPose(book, w, h, k % 2 ? -24 : 24));
      if (!existing) {
        g.shade(14, 0.92, 0);
        this.add(g);
      }
      const from = { ...g.pose };
      const to = { x: 0, y: 0, s: 1, rot: 0 };
      const { blur, tint, opacity } = g;
      g.start = now + (existing ? 0 : RELEASE.flyAt + k * RELEASE.stagger) * this.slow;
      g.land = () => {
        reveal?.();
        onLand(id);
      };
      g.target = target;
      g.step = (ms) => {
        if (!g.rect) {
          // The wall recycled the target. Fade from the last painted position, then land once.
          g.target = undefined;
          const current = g.opacity;
          g.step = (elapsed) => {
            g.shade(g.blur, g.tint, current * (1 - clamp((elapsed - ms) / 120)));
            return elapsed >= ms + 120;
          };
          return false;
        }
        to.x = g.rect.left;
        to.y = g.rect.top;
        const t = clamp(ms / RELEASE.fly);
        g.move(from, to, ease.outC(t), overshoot(t));
        g.shade(
          mix(blur, 0, ease.outC(clamp((ms - 300) / RELEASE.clear))),
          mix(tint, 0, ease.outC(clamp((ms - RELEASE.clearAt) / RELEASE.clear))),
          mix(opacity, 1, clamp(ms / (existing ? 80 : 100))),
        );
        return t >= 1;
      };
    });
    this.host.append(this.batch);
  }

  finish() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const g of this.ghosts.values()) this.end(g);
    this.flash?.finish();
    this.flash = undefined;
    this.report();
  }

  clear() {
    this.finish();
  }

  private add(g: Ghost) {
    this.ghosts.set(g.id, g);
    this.batch.append(g.el);
    if (this.run) this.run.ghosts++;
  }

  private end(g: Ghost) {
    this.ghosts.delete(g.id);
    g.el.remove();
    g.land?.();
  }

  private begin(kind: FxReport["kind"]) {
    this.report();
    const now = performance.now();
    if (this.onReport) this.run = { kind, start: now, last: now, ms: 0, frames: 0, worstFrame: 0, ghosts: 0 };
    if (!this.raf) this.raf = requestAnimationFrame(this.tick);
    return now;
  }

  private report() {
    const r = this.run;
    this.run = undefined;
    if (r && r.frames > 1) {
      const { start, last, ...report } = r;
      this.onReport?.({ ...report, ms: Math.round(last - start), worstFrame: Math.round(r.worstFrame) });
    }
  }

  private tick = (now: number) => {
    const r = this.run;
    if (r) {
      if (r.frames++) r.worstFrame = Math.max(r.worstFrame, now - r.last);
      r.last = now;
    }
    for (const g of this.ghosts.values()) if (g.target && now >= g.start) g.rect = g.target();
    for (const g of this.ghosts.values()) {
      if (now >= g.start && g.step((now - g.start) / this.slow)) this.end(g);
    }
    this.raf = this.active ? requestAnimationFrame(this.tick) : 0;
    if (!this.active) this.report();
  };
}
