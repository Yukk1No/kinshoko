import { animate, type AnimationPlaybackControls } from "motion/react";
import { useCallback, useLayoutEffect, useRef } from "react";
import { arcSpring, mix } from "../ui/motion";

export function takeFocus(to: HTMLElement | null | undefined) {
  const active = document.activeElement;
  if (active && active !== document.body && !active.closest("[inert]")) return;
  to?.focus({ preventScroll: true });
}

/** 结果条里的词只定位一次，前后的引号不随字飞。 */
function wordBox(label: HTMLElement, word: string) {
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const at = walker.currentNode.textContent!.indexOf(word);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(walker.currentNode, at);
    range.setEnd(walker.currentNode, at + word.length);
    return range.getBoundingClientRect?.();
  }
}

export function shoot(host: DOMRect, el: HTMLElement | null, selector?: string, word?: string) {
  if (!el?.isConnected) return null;
  const box = el.getBoundingClientRect();
  if (!box.width || !box.height || box.bottom <= host.top || box.top >= host.bottom) return null;
  const label = selector ? el.querySelector<HTMLElement>(selector) : null;
  if (selector && !label) return null;
  const style = label && getComputedStyle(label);
  const line = label?.getBoundingClientRect() ?? box;
  const part = label && word && wordBox(label, word);
  const inset = style ? parseFloat(style.paddingLeft) || 0 : box.width / 2;
  return {
    el,
    label,
    x: box.left - host.left,
    y: box.top - host.top,
    w: box.width,
    h: box.height,
    left: (part ? part.left : line.left + inset) - host.left,
    middle: line.top + line.height / 2 - host.top,
    font: parseFloat(style?.fontSize ?? "") || 0,
  };
}

export type Shot = NonNullable<ReturnType<typeof shoot>>;

export function useFlight(scope?: unknown) {
  const layer = useRef<HTMLDivElement>(null);
  const flight = useRef<ReturnType<typeof startFlight> | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies(scope): 切换安全范围同步撤下旧纸面
  useLayoutEffect(() => () => flight.current?.end(), [scope]);
  const start = useCallback((a: Shot, b: Shot, text: string | null, at = 0) => {
    flight.current = startFlight(layer.current!, a, b, text, at, () => {
      flight.current = null;
    });
    return flight.current;
  }, []);
  return { layer, flight, start };
}

/** 固定纸面，名字抵消纸面的非等比缩放。动画帧不读布局。 */
function startFlight(host: HTMLElement, a: Shot, b: Shot, text: string | null, start: number, done: () => void) {
  const plate = document.createElement("div");
  const name = document.createElement("span");
  plate.className = "pw-flight-plate";
  name.className = "pw-flight-name k-name";
  name.textContent = text ?? b.label?.textContent ?? a.label?.textContent ?? "";
  const font = Math.max(a.font, b.font) || 1;
  name.style.fontSize = `${font}px`;
  const { w, h } = a;
  plate.style.cssText = `width:${w}px;height:${h}px`;
  plate.append(name);
  let q = start;
  let playing: AnimationPlaybackControls | undefined;
  const draw = (value: number) => {
    q = value;
    const x = mix(a.x, b.x, q);
    const y = mix(a.y, b.y, q);
    const sx = mix(a.w, b.w, q) / w;
    const sy = mix(a.h, b.h, q) / h;
    const dx = (mix(a.left, b.left, q) - x) / sx;
    const dy = (mix(a.middle, b.middle, q) - y) / sy;
    const scale = mix(a.font || font, b.font || font, q) / font;
    plate.style.transform = `translate(${x}px, ${y}px) scale(${sx}, ${sy})`;
    name.style.transform = `translate(${dx}px, ${dy}px) scale(${scale / sx}, ${scale / sy}) translateY(-50%)`;
    if (!b.label) plate.style.opacity = String(Math.min(1, (1 - q) / 0.3));
  };
  // 画师资料可能晚到，滚动时也只在事件里更新端点。
  const refresh = () => {
    const rect = host.getBoundingClientRect();
    Object.assign(a, shoot(rect, a.el, ".pw-dir-name"));
    Object.assign(b, shoot(rect, b.el, ".pw-artist-hero-name"));
    const title = b.label?.textContent;
    if (title && title !== name.textContent) name.textContent = title;
  };
  let events: AbortController | undefined;
  if (text === null && b.label) {
    events = new AbortController();
    const observer = new MutationObserver(refresh);
    events.signal.onabort = () => observer.disconnect();
    observer.observe(b.label, { childList: true, characterData: true, subtree: true });
    host.parentElement!.addEventListener("scroll", refresh, { capture: true, signal: events.signal });
    window.addEventListener("resize", refresh, { signal: events.signal });
  }
  for (const side of [a, b]) if (side.label && side.el.isConnected) side.el.dataset.flying = "";
  draw(q);
  host.append(plate);
  const end = () => {
    playing?.stop();
    events?.abort();
    plate.remove();
    for (const side of [a, b]) delete side.el.dataset.flying;
    done();
  };
  return {
    end,
    artist: a.el.dataset.userId,
    shot: (rect: DOMRect) => shoot(rect, plate, ".pw-flight-name"),
    go(to: 0 | 1) {
      playing?.stop();
      playing = animate(q, to, { ...arcSpring.smooth, onUpdate: draw, onComplete: end });
    },
  };
}
