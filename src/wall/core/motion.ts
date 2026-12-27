// Shared CSS token motion helpers and safe DOM lookup by item id.

/** Read a CSS duration token in milliseconds (0 when reduced motion zeroes tokens). */
export const tokenMs = (name: string) => {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const value = parseFloat(raw);
  return Number.isFinite(value) ? (raw.endsWith("ms") ? value : value * 1000) : 0;
};

/** Read a CSS easing token; defaults to "linear" in test environments. */
export const tokenEasing = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "linear";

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
  const view = scroller.getBoundingClientRect();
  const inView = rect.right > view.left && rect.left < view.right && rect.bottom > view.top && rect.top < view.bottom;
  return rect.width > 0 && rect.height > 0 && inView ? { el, rect } : null;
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
    badges.push(...sibling.querySelectorAll<HTMLElement>("[data-wall-badge]"));
  }
  return badges;
}
