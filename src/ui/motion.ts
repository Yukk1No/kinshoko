/**
 * 脚本里过渡的唯一来源（design/ui-system/scales.md「动效」）。样式里的时长与曲线在 src/styles/tokens.css；
 * 用 motion 写的过渡从这里取，不另写数值。减弱动效下由调用方换成 `{ duration: 0 }`（src/ui/reducedMotion.ts）。
 */
export { spring } from "./vendor/fluid/springs";

/** 单个 CSS 时长令牌，生产样式可将 260ms 写成 .26s。 */
export function tokenMs(name: string, style = getComputedStyle(document.documentElement)) {
  const raw = style.getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? (raw.endsWith("ms") ? value : value * 1000) : 0;
}

/** 从同一份样式快照取一条过渡，保留所在窗口的时长和曲线。 */
export function motionTiming(style: CSSStyleDeclaration, time = "--t-slow", curve = "--ease") {
  return { duration: tokenMs(time, style), easing: style.getPropertyValue(curve).trim() || "ease" };
}

/**
 * Arc Library 的三档弹簧：按钮与 dock 的形变、浮岛、悬浮栏、查看器飞入。`island` 只给右下角的进度胶囊（Island.tsx）：
 * 比 morph 再软一点，拉开和收拢都带一点惯性；样式表里同一条曲线是 --spring-island。
 */
export const arcSpring = {
  snappy: { type: "spring" as const, visualDuration: 0.26, bounce: 0.12 },
  morph: { type: "spring" as const, visualDuration: 0.42, bounce: 0.16 },
  smooth: { type: "spring" as const, visualDuration: 0.4, bounce: 0 },
  island: { type: "spring" as const, visualDuration: 0.46, bounce: 0.24 },
};

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Measure the whole frame before the first style write, without copying the live set. */
export function motionFrame<T>(items: ReadonlyMap<string, T>, read: (item: T) => void, write: (item: T) => void) {
  items.forEach(read);
  items.forEach(write);
}

/** Release once, either at the deadline or when interrupted. */
export function afterMotion(ms: number, release: () => void) {
  let timer = window.setTimeout(end, ms);
  function end() {
    if (!timer) return;
    clearTimeout(timer);
    timer = 0;
    release();
  }
  return end;
}

/** One-shot effects. Only animations owning cleanup need a watchdog. */
export function animateSafe(
  el: Element,
  frames: Keyframe[] | PropertyIndexedKeyframes,
  timing: KeyframeAnimationOptions & { duration: number },
  done?: (motion?: Animation) => void,
) {
  let motion: Animation;
  try {
    motion = el.animate(frames, timing);
  } catch {
    done?.();
    return;
  }
  if (done) {
    const end = afterMotion(timing.duration + (timing.delay ?? 0) + 64, () => {
      motion.onfinish = motion.oncancel = null;
      if (motion.playState === "running" || motion.playState === "paused") motion.cancel();
      done(motion);
    });
    motion.onfinish = motion.oncancel = end;
    motion.finished.then(end, end);
  }
  return motion;
}
