import { useCallback, useRef, useState, type RefObject } from "react";
import { animateSafe, mix } from "../ui/motion";
import { clamp, ease } from "./sealbook";

type ImageRef = { id: string; src: string };
type Size = { w: number; h: number };
export type FxSource = ImageRef & { rect: DOMRect };
export type FxArrival = ImageRef & Size & { target: () => DOMRect | null; reveal?: () => void };
export type FxReport = { kind: "seal" | "release"; ms: number; frames: number; worstFrame: number; ghosts: number };
export const SEAL = { obscure: 240, flyAt: 260, stagger: 30, fly: 520, fade: 140 };
export const RELEASE = { burstAt: 120, flyAt: 150, stagger: 55, fly: 760, clearAt: 260, clear: 420 };
export const MAX_GHOSTS = 40;
const reflow = (delay: number, duration: number) =>
  ({ delay, duration, easing: "cubic-bezier(0.65, 0, 0.35, 1)", fill: "backwards", expiresIn: 1500 }) as const;
export const SAFE_REFLOW = { seal: reflow(SEAL.flyAt + 20, 620), release: reflow(40, 680) };
export const sealBook = () => document.querySelector(".seal-book")?.getBoundingClientRect();

// Both walls share a mounted index. Rebuild only when virtualization recycles a landing site.
type Root = HTMLElement | null | undefined;
export function visibleTargets(root: Root, selector: string, key: string, image: string, ids?: ReadonlySet<string>) {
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
    const { width: w, height: h, top, bottom, left, right } = rect;
    if (!w || !h || bottom < view.top || top > view.bottom || right < view.left || left > view.right) continue;
    const img = node.querySelector<HTMLImageElement>(image);
    if (!img) continue;
    const target = () => {
      const el = nodes.get(id);
      if (el && (!root.contains(el) || el.dataset[key] !== id || !el.matches(selector))) index();
      const r = nodes.get(id)?.getBoundingClientRect();
      return r?.width && r.height ? r : null;
    };
    const reveal = () => {
      const el = nodes.get(id);
      if (ids && el?.dataset[key] === id) el.classList.remove("is-arriving");
    };
    targets.push({ id, src: img.currentSrc || img.src, rect, w, h, target, reveal });
    if (targets.length === MAX_GHOSTS) break;
  }
  return targets;
}

const NONE: ReadonlySet<string> = new Set();
export function useSealLayer(due?: RefObject<number>) {
  const fx = useRef<SealFx | null>(null);
  const [arriving, setArriving] = useState(NONE);
  const fxHost = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host) return;
      fx.current = new SealFx(host);
      return () => {
        if (due) due.current = 0;
        fx.current?.clear();
        fx.current = null;
        host.replaceChildren();
      };
    },
    [due],
  );
  const release = useCallback((layer: SealFx, targets: FxArrival[], book: DOMRect) => {
    if (!targets.length) return;
    const remaining = new Set(targets.map((t) => t.id));
    setArriving(new Set(remaining));
    layer.release(targets, book, (id) => {
      remaining.delete(id);
      setArriving(remaining.size ? new Set(remaining) : NONE);
    });
  }, []);
  return { fx, fxHost, arriving, reset: () => setArriving(NONE), release };
}

const overshoot = ease.back(1.9);
const progress = (ms: number, duration: number) => ease.outC(clamp(ms / duration));
const bookPose = (book: DOMRect, w: number, h: number, rot: number) => ({
  x: book.left + (book.width - w) / 2,
  y: book.top + (book.height - h) / 2,
  s: clamp(28 / Math.max(w, h), 0.02, 1),
  rot,
});
type Pose = ReturnType<typeof bookPose>;

class Ghost {
  el = document.createElement("div");
  img = document.createElement("img");
  wash = document.createElement("div");
  blur = 0;
  tint = 0;
  opacity = 1;
  start = 0;
  target?: FxArrival["target"];
  rect?: DOMRect | null;
  land?: () => void;
  step!: (ms: number) => boolean;

  constructor(
    readonly source: ImageRef & Size,
    readonly pose: Pose,
  ) {
    const { w, h, src } = source;
    this.el.className = "fx-ghost";
    this.el.style.cssText = `width:${w}px;height:${h}px`;
    Object.assign(this.img, { alt: "", decoding: "async", src });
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
  mask(blur: number, tint: number, opacity: number) {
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
    const now = performance.now();
    for (const { id, src, rect } of sources) {
      if (this.ghosts.size >= MAX_GHOSTS) break;
      if (this.ghosts.has(id)) continue;
      const source = { id, src, w: rect.width, h: rect.height };
      this.add(new Ghost(source, { x: rect.left, y: rect.top, s: 1, rot: 0 }));
    }
    let k = 0;
    for (const g of this.ghosts.values()) {
      const turning = !!g.step;
      const at = turning ? 40 + k * 20 : SEAL.flyAt + k * SEAL.stagger;
      const duration = turning ? SEAL.fly - 80 : SEAL.fly;
      const to = bookPose(book, g.source.w, g.source.h, k++ % 2 ? 14 : -14);
      const from = { ...g.pose };
      const lift = turning ? from : { ...from, s: 0.94 };
      const { blur, tint, opacity } = g;
      g.target = g.land = undefined;
      g.start = now;
      g.step = (ms) => {
        if (ms >= at) g.move(lift, to, ease.inC(clamp((ms - at) / duration)));
        else if (g.pose.s !== lift.s) g.move(from, lift, progress(ms, 220));
        g.mask(
          mix(blur, 14, progress(ms, turning ? 200 : SEAL.obscure)),
          mix(tint, 0.92, progress(ms, turning ? 200 : SEAL.obscure - 20)),
          mix(opacity, 1, clamp(ms / 60)) * clamp((at + duration - ms) / SEAL.fade),
        );
        return ms >= at + duration;
      };
    }
    this.begin("seal", now);
  }
  release(arrivals: FxArrival[], book: DOMRect, onLand: (id: string) => void) {
    const now = performance.now();
    arrivals.slice(0, MAX_GHOSTS).forEach(({ id, src, w, h, target, reveal }, k) => {
      const existing = this.ghosts.get(id);
      const g = existing ?? this.add(new Ghost({ id, src, w, h }, bookPose(book, w, h, k % 2 ? -24 : 24)));
      if (!existing) g.mask(14, 0.92, 0);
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
          g.target = undefined;
          const p = g.opacity;
          g.step = (elapsed) => {
            g.mask(g.blur, g.tint, p * clamp(1 - (elapsed - ms) / 120));
            return elapsed >= ms + 120;
          };
          return false;
        }
        to.x = g.rect.left;
        to.y = g.rect.top;
        const t = clamp(ms / RELEASE.fly);
        g.move(from, to, ease.outC(t), overshoot(t));
        g.mask(
          mix(blur, 0, progress(ms - 300, RELEASE.clear)),
          mix(tint, 0, progress(ms - RELEASE.clearAt, RELEASE.clear)),
          mix(opacity, 1, clamp(ms / (existing ? 80 : 100))),
        );
        return t >= 1;
      };
    });
    this.begin("release", now);
    const { x, y } = bookPose(book, 40, 40, 0);
    this.burst.style.cssText = `left:${x}px;top:${y}px`;
    const duration = 620 * this.slow;
    const delay = RELEASE.burstAt * this.slow;
    const frames = { transform: ["scale(1)", "scale(9)"], opacity: [0.75, 0] };
    this.flash = animateSafe(this.burst, frames, { duration, delay, easing: "cubic-bezier(.2,.8,.2,1)", fill: "both" });
  }
  private add(g: Ghost) {
    this.ghosts.set(g.source.id, g);
    this.batch.append(g.el);
    return g;
  }
  private begin(kind: FxReport["kind"], start: number) {
    this.report(true);
    if (!this.active) return;
    const ghosts = this.batch.childElementCount;
    if (this.onReport) this.run = { kind, start, last: start, ms: 0, frames: 0, worstFrame: 0, ghosts };
    if (ghosts) this.host.append(this.batch);
    this.raf ||= requestAnimationFrame(this.tick);
  }
  private end(g: Ghost) {
    this.ghosts.delete(g.source.id);
    g.el.remove();
    g.land?.();
  }
  clear() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const g of this.ghosts.values()) this.end(g);
    this.report(true);
  }
  private report(interrupted = false) {
    if (interrupted) this.flash?.cancel();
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
    for (const g of this.ghosts.values()) if (now >= g.start && g.step((now - g.start) / this.slow)) this.end(g);
    this.raf = this.active ? requestAnimationFrame(this.tick) : 0;
    if (!this.active) this.report();
  };
}
