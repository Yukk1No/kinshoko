// 降级离场淡出微缩（`--t-pop` 220ms，`opacity: 1 → 0`, `scale: 1 → 0.96`）与兄弟角标同步退场。
import { tokenEasing, tokenMs } from "../core";
import { FADE_DURATION_FALLBACK_MS, type BadgeSnapshot, type CardSnapshot } from "./types";

export type ActiveFade = {
  id: string;
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  badges: HTMLElement[];
  animations: Animation[];
  timer: number;
  done: boolean;
};

function fadeDurationMs(): number {
  const ms = tokenMs("--t-pop");
  return ms > 0 ? ms : FADE_DURATION_FALLBACK_MS;
}

function badgeDurationMs(forPeel: boolean): number {
  if (!forPeel) return fadeDurationMs();
  const ms = tokenMs("--t-fast");
  return ms > 0 ? ms : 120;
}

function animateNode(el: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
  if (typeof el.animate !== "function") return null;
  try {
    return el.animate(keyframes, options);
  } catch {
    return null;
  }
}

/** 仅播放卡片兄弟角标的同步退场（Peel 卡片起撕时使用，避免角标残留原地）。 */
export function mountBadgeExits(
  track: HTMLElement,
  badges: readonly BadgeSnapshot[],
  forPeel: boolean,
  onDone?: () => void,
  offsetY = 0,
): { els: HTMLElement[]; animations: Animation[]; timer: number } {
  if (!badges.length) return { els: [], animations: [], timer: 0 };
  const duration = badgeDurationMs(forPeel);
  const easing = tokenEasing("--ease");
  const els: HTMLElement[] = [];
  const animations: Animation[] = [];

  for (const badge of badges) {
    badge.clone.style.left = `${badge.x}px`;
    badge.clone.style.top = `${badge.y + offsetY}px`;
    track.appendChild(badge.clone);
    els.push(badge.clone);
    const anim = animateNode(
      badge.clone,
      [
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.92)" },
      ],
      { duration, easing, fill: "forwards" },
    );
    if (anim) animations.push(anim);
  }

  const timer = window.setTimeout(() => {
    for (const anim of animations) anim.cancel();
    for (const el of els) el.remove();
    onDone?.();
  }, duration + 32);

  return { els, animations, timer };
}

/**
 * 挂载并播放单张卡片的降级淡出微缩（`--t-pop` 220 ms，`opacity: 1 → 0`, `scale: 1 → 0.96`）。
 */
export function startFadeExit(
  track: HTMLElement,
  snapshot: CardSnapshot,
  onFinish: (fade: ActiveFade) => void,
  offsetY = 0,
): ActiveFade {
  const duration = fadeDurationMs();
  const easing = tokenEasing("--ease");

  const el = document.createElement("div");
  el.className = "wall-exit-fade";
  el.dataset.exitId = snapshot.id;
  el.dataset.exitKind = "fade";
  if (snapshot.veiled) el.dataset.veiled = "true";
  el.style.left = `${snapshot.x}px`;
  el.style.top = `${snapshot.y + offsetY}px`;
  el.style.width = `${snapshot.width}px`;
  el.style.height = `${snapshot.height}px`;
  el.style.borderRadius = `${snapshot.radius}px`;
  el.appendChild(snapshot.canvas);
  track.appendChild(el);

  const animations: Animation[] = [];
  const cardAnim = animateNode(
    el,
    [
      { opacity: 1, transform: "scale(1)" },
      { opacity: 0, transform: "scale(0.96)" },
    ],
    { duration, easing, fill: "forwards" },
  );
  if (cardAnim) animations.push(cardAnim);

  const badgeRun = mountBadgeExits(track, snapshot.badges, false, undefined, offsetY);
  animations.push(...badgeRun.animations);

  const entry: ActiveFade = {
    id: snapshot.id,
    el,
    canvas: snapshot.canvas,
    badges: badgeRun.els,
    animations,
    timer: 0,
    done: false,
  };

  const finish = () => {
    if (entry.done) return;
    entry.done = true;
    clearTimeout(entry.timer);
    clearTimeout(badgeRun.timer);
    for (const anim of entry.animations) anim.cancel();
    entry.el.remove();
    for (const b of entry.badges) b.remove();
    entry.canvas.width = 0;
    entry.canvas.height = 0;
    onFinish(entry);
  };

  if (cardAnim) {
    cardAnim.onfinish = finish;
  }
  entry.timer = window.setTimeout(finish, duration + 40);
  return entry;
}

export function disposeFadeExit(entry: ActiveFade): void {
  if (entry.done) return;
  entry.done = true;
  clearTimeout(entry.timer);
  for (const anim of entry.animations) anim.cancel();
  entry.el.remove();
  for (const b of entry.badges) b.remove();
  entry.canvas.width = 0;
  entry.canvas.height = 0;
}
