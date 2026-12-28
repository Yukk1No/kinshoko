// Adapted from fluid-functionalism (MIT), Copyright (c) 2026 Micka Touillaud.
import type { MouseEvent } from "react";
import { spring as generate } from "motion";
import { spring } from "../../motion";

const ROW = "[data-fluid-index]";
const CONTROL = "input, textarea, select, button, a, summary, [contenteditable], [role='textbox'], [role='searchbox'], [role='button']";
// Sample the Motion token once. The global reduced-motion rule zeroes CSS transitions.
const duration = spring.moderate.duration * 1000;
const curve = generate({ duration, bounce: spring.moderate.bounce, keyframes: [0, 1] });
const easing = Array.from({ length: 21 }, (_, i) => curve.next(duration * i / 20).value).join(",");

// Only gaps need a search. Prefer a hit, then nearest center, with ties going up.
function nearest(root: HTMLElement, y: number) {
  const rows = root.querySelectorAll<HTMLElement>(`${ROW}:not([inert], [inert] *)`);
  let best: HTMLElement | null = null;
  let distance = Infinity;
  for (let lo = 0, hi = rows.length; lo < hi;) {
    const i = (lo + hi) >>> 1;
    const { top, bottom } = rows[i].getBoundingClientRect();
    if (top <= y && y <= bottom) return rows[i];
    const d = Math.abs(y - (top + bottom) / 2);
    if (d < distance || (d === distance && top < y)) {
      best = rows[i];
      distance = d;
    }
    if (y < top) hi = i;
    else lo = i + 1;
  }
  return best;
}

export function fluidHover(indented: boolean, gapClick: boolean) {
  let root: HTMLElement, target: Element, y: number;
  let active: HTMLElement | null = null;
  let pill: HTMLSpanElement | null = null, width: number, height: number;
  let frame = 0;
  let observer: ResizeObserver;
  const schedule = () => { frame ||= requestAnimationFrame(update); };
  function leave() {
    cancelAnimationFrame(frame);
    frame = 0;
    observer.disconnect();
    target = root;
    delete root.dataset.fluidHoverActiveIndex;
    pill?.remove();
    active = pill = null;
  }
  function update() {
    frame = 0;
    const direct = target.closest<HTMLElement>(ROW);
    const row = direct && root.contains(direct) && !direct.closest("[inert]") ? direct : nearest(root, y);
    if (!row) return leave();
    const { offsetWidth: w, offsetHeight: h } = row;
    if (!w || !h) return leave();
    // Layout coordinates ignore transforms on moving ancestors.
    let top = row.offsetTop, left = row.offsetLeft;
    for (let el = row.offsetParent; el instanceof HTMLElement && el !== root && root.contains(el); el = el.offsetParent) {
      top += el.offsetTop + el.clientTop;
      left += el.offsetLeft + el.clientLeft;
    }
    if (!pill) {
      width = w;
      height = h;
      pill = document.createElement("span");
      pill.className = "k-fluid-pill";
      pill.ariaHidden = "true";
      pill.style.cssText = `top:0;height:${h}px;transform-origin:0 0;transition:transform ${duration}ms linear(${easing})`;
      if (indented) pill.style.width = `${w}px`;
      root.prepend(pill);
      observer.observe(root);
    }
    if (active && active !== row) observer.unobserve(active);
    if (active !== row) observer.observe(row);
    active = row;
    if (stale()) root.dataset.fluidHoverActiveIndex = row.dataset.fluidIndex;
    pill.style.transform = `translate(${indented ? left : 0}px, ${top}px) scale(${indented ? w / width : 1}, ${h / height})`;
  }
  const stale = () => active?.dataset.fluidIndex !== root.dataset.fluidHoverActiveIndex;
  return {
    validate() {
      if (active && (!root.contains(active) || active.closest("[inert]"))) leave();
      else if (active && stale()) {
        target = root;
        schedule();
      }
    },
    handlers: {
      ref(el: HTMLDivElement | null) {
        if (!el) return;
        root = el;
        observer = new ResizeObserver(schedule);
        return leave;
      },
      onMouseMove(e: MouseEvent) {
        if (!root.contains(e.target as Element)) return;
        target = e.target as Element;
        y = e.clientY;
        if (!active?.contains(target)) schedule();
      },
      onMouseLeave: leave,
      onClick(e: MouseEvent) {
        const hit = e.target as Element;
        if (!gapClick || !active || stale() || !root.contains(active) || active.closest("[inert]")) return;
        if (root.contains(hit) && !hit.closest(`${ROW},${CONTROL}`))
          (active.querySelector<HTMLElement>("button, a[href], [role='button']") ?? active).click();
      },
    },
  };
}
