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
