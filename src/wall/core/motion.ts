import type { Box } from "./layout";
// Shared CSS token motion helpers and safe DOM lookup by item id.

/** Read a CSS duration token in milliseconds (0 when reduced motion zeroes tokens). */
export const tokenMs = (name: string, style = getComputedStyle(document.documentElement)) => {
  const raw = style.getPropertyValue(name).trim();
  const value = parseFloat(raw);
  return Number.isFinite(value) ? (raw.endsWith("ms") ? value : value * 1000) : 0;
};

/** Read a CSS easing token; defaults to "linear" in test environments. */
export const tokenEasing = (name: string, style = getComputedStyle(document.documentElement)) =>
  style.getPropertyValue(name).trim() || "linear";

/** Locate a mounted wall item element by dataset id without building a CSS attribute selector (#716). */
export function findWallItem(root: ParentNode | null | undefined, id: string): HTMLElement | null {
  if (!root) return null;
  for (const node of root.querySelectorAll<HTMLElement>("[data-wall-item]")) {
    if (node.dataset.wallItem === id) return node;
  }
  return null;
}

/**
 * The mounted item's element and box when at least part of it shows inside its wall's scroller
 * (`[data-wall-scroller]`); null when it is not mounted, has no size, or is scrolled out of view.
 */
export function visibleWallItem(
  root: ParentNode | null | undefined,
  id: string,
): { el: HTMLElement; rect: DOMRect } | null {
  const el = findWallItem(root, id);
  const scroller = el?.closest<HTMLElement>("[data-wall-scroller]");
  if (!el || !scroller) return null;
  const rect = el.getBoundingClientRect();
  return intersects(rect, scroller.getBoundingClientRect()) ? { el, rect } : null;
}

export function intersects(rect: DOMRect, view: DOMRect) {
  const { width, height, right, left, top, bottom } = rect;
  return width > 0 && height > 0 && right > view.left && left < view.right && bottom > view.top && top < view.bottom;
}

/**
 * Corner marks that travel with an item: every `[data-wall-badge]` in the siblings after it, up to the next item.
 * They sit outside the item (an option holds no focusable children), so whatever moves the item moves them too.
 */
export function wallBadges(item: HTMLElement): HTMLElement[] {
  const badges: HTMLElement[] = [];
  for (
    let sibling = item.nextElementSibling;
    sibling instanceof HTMLElement && sibling.dataset.wallItem === undefined;
    sibling = sibling.nextElementSibling
  ) {
    if (sibling.dataset.wallBadge !== undefined) badges.push(sibling);
    if (sibling.firstElementChild) badges.push(...sibling.querySelectorAll<HTMLElement>("[data-wall-badge]"));
  }
  return badges;
}

export type Rect = Pick<DOMRect, "x" | "y" | "width" | "height">;

/** All layout boxes share the scroller's origin, including sections below a header. */
export function boxRect(box: Box, origin: { left: number; top: number }) {
  return { x: origin.left + box.x, y: origin.top + box.y, width: box.w, height: box.h };
}

/** Both tray and reflow use the top-left corner. Keep the 2D transform list for interrupted wall slides. */
export function flipTransform(from: Rect | Box, to: Rect, planar = false) {
  if (!to.width || !to.height) return "none";
  const w = "w" in from ? from.w : from.width;
  const h = "h" in from ? from.h : from.height;
  const offset = `${from.x - to.x}px, ${from.y - to.y}px`;
  const move = planar ? `translate(${offset})` : `translate3d(${offset}, 0)`;
  return `${move} scale(${w / to.width}, ${h / to.height})`;
}

export function flipItem(
  node: HTMLElement,
  old: Rect,
  next: Rect,
  timing: KeyframeAnimationOptions,
  motions: Map<string, Animation>,
  start?: Animation["startTime"],
) {
  const dx = old.x - next.x;
  const dy = old.y - next.y;
  const dw = old.width - next.width;
  const dh = old.height - next.height;
  if (!next.width || !next.height || Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dw), Math.abs(dh)) < 0.5) return;
  const id = node.dataset.wallItem!;
  const play = (el: HTMLElement, key: string, transform: string) => {
    const motion = el.animate([{ transform }, { transform: "none" }], timing);
    if (start != null) motion.startTime = start;
    motions.set(key, motion);
    motion.onfinish = motion.oncancel = () => {
      if (motions.get(key) === motion) motions.delete(key);
    };
  };
  play(node, id, flipTransform(old, next, true));
  for (const badge of wallBadges(node)) {
    const corner = badge.dataset.wallBadge!;
    const x = corner.endsWith("-end") ? dx + dw : dx;
    const y = corner.startsWith("bottom-") ? dy + dh : dy;
    play(badge, `${id}\n${corner}`, `translate(${x}px, ${y}px)`);
  }
}
