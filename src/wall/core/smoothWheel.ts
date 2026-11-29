// Critically damped wheel scroll interpolation (#109).

import { reducedNow } from "../../ui/reducedMotion";

export const SPRING_TAU_MS = 120;

export type Spring = { position: number; velocity: number; target: number };

/** Exact analytical step of a critically damped spring over `dt` ms. */
export function springStep(s: Spring, dt: number, tau = SPRING_TAU_MS): Spring {
  const w = 1 / tau;
  const e0 = s.position - s.target;
  const c = s.velocity + w * e0;
  const decay = Math.exp(-w * dt);
  return { target: s.target, position: s.target + (e0 + c * dt) * decay, velocity: (s.velocity - w * c * dt) * decay };
}

/** Add a wheel notch delta to the spring target and impulse velocity. */
export function addNotch(s: Spring, delta: number, tau = SPRING_TAU_MS): Spring {
  return { position: s.position, target: s.target + delta, velocity: s.velocity + delta / tau };
}

type WheelLike = { deltaMode: number; deltaX: number; deltaY: number; wheelDeltaY?: number };

/** Distinguish precision touchpads/high-res wheels from discrete mouse wheel notches. */
export function isPreciseWheel(e: WheelLike): boolean {
  if (e.deltaMode !== 0) return false;
  if (e.deltaX !== 0) return true;
  if (typeof e.wheelDeltaY === "number" && e.wheelDeltaY !== 0) return e.wheelDeltaY % 120 !== 0;
  return !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 50;
}

const PRECISE_STICKY_MS = 400;
const LINE_PX = 40;

export type SmoothWheelOptions = {
  limit: () => number;
  reducedMotion?: () => boolean;
  now?: () => number;
  raf?: (cb: (t: number) => void) => number;
  caf?: (id: number) => void;
};

/** Intercept discrete mouse wheel events on a scroll container for critically damped smoothing. */
export function createSmoothWheel(el: HTMLElement, o: SmoothWheelOptions) {
  const now = o.now ?? (() => performance.now());
  const raf = o.raf ?? ((cb) => requestAnimationFrame(cb));
  const caf = o.caf ?? ((id) => cancelAnimationFrame(id));
  const reduced = o.reducedMotion ?? reducedNow;
  let spring: Spring | null = null;
  let written = 0;
  let last = 0;
  let frame = 0;
  let fresh = false;
  let pressed = false;
  let preciseUntil = -Infinity;

  const stop = () => {
    if (frame) caf(frame);
    frame = 0;
    spring = null;
  };
  const clamp = (s: Spring): Spring => {
    const target = Math.max(0, Math.min(s.target, o.limit()));
    if (target === s.target) return s;
    return { position: s.position, target, velocity: -(s.position - target) / SPRING_TAU_MS };
  };
  const step = (t: number) => {
    frame = 0;
    if (!spring) return;
    if (Math.abs(el.scrollTop - written) > 1.5) {
      spring = null;
      return;
    }
    spring = springStep(spring, fresh ? Math.max(t - last, 1000 / 60) : Math.max(1, t - last));
    fresh = false;
    last = t;
    const done = Math.abs(spring.position - spring.target) < 0.5 && Math.abs(spring.velocity) < 0.01;
    el.scrollTop = done ? spring.target : spring.position;
    written = done ? spring.target : spring.position;
    if (done) spring = null;
    else frame = raf(step);
  };

  const wheel = (e: WheelEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
    const t = now();
    const legacy = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
    if (isPreciseWheel({ deltaMode: e.deltaMode, deltaX: e.deltaX, deltaY: e.deltaY, wheelDeltaY: legacy })) {
      preciseUntil = t + PRECISE_STICKY_MS;
      stop();
      return;
    }
    if (t < preciseUntil || pressed || reduced() || e.deltaY === 0) {
      if (t < preciseUntil) preciseUntil = t + PRECISE_STICKY_MS;
      stop();
      return;
    }
    e.preventDefault();
    const delta =
      e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaMode === 2 ? e.deltaY * el.clientHeight * 0.875 : e.deltaY;
    if (!spring || Math.abs(el.scrollTop - written) > 1.5) {
      spring = { position: el.scrollTop, velocity: 0, target: el.scrollTop };
      written = el.scrollTop;
      last = t;
      fresh = true;
    }
    spring = clamp(addNotch(spring, delta));
    if (!frame) frame = raf(step);
  };
  const press = () => {
    pressed = true;
    stop();
  };
  const release = () => {
    pressed = false;
  };

  el.addEventListener("wheel", wheel, { passive: false });
  el.addEventListener("pointerdown", press);
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  return {
    stop,
    dispose() {
      stop();
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("pointerdown", press);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    },
  };
}
