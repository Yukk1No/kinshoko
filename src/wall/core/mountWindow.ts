// Virtualized mount window chunking and prefetch ordering (#109).

import { visible, type Layout } from "./layout";

export const MOUNT_CHUNK = 256;

export type MountWindow = { top: number; bottom: number };

/**
 * Compute chunk-aligned mount range [top, bottom). Reuses the previous reference while the viewport stays
 * within half an overscan of both edges so small scroll steps do not trigger React re-renders.
 */
export function mountWindow(
  prev: MountWindow | null,
  scrollTop: number,
  height: number,
  overscan: number,
): MountWindow {
  const margin = overscan / 2;
  if (prev && prev.top <= scrollTop - margin && prev.bottom >= scrollTop + height + margin) return prev;
  return {
    top: Math.floor((scrollTop - overscan) / MOUNT_CHUNK) * MOUNT_CHUNK,
    bottom: Math.ceil((scrollTop + height + overscan) / MOUNT_CHUNK) * MOUNT_CHUNK,
  };
}

/**
 * Return item indices outside the mount window within `distance` px ahead in `direction`, ordered nearest-first.
 */
export function prefetchOrder(layout: Layout, mounted: MountWindow, direction: 1 | -1, distance: number): number[] {
  if (direction > 0) {
    return visible(layout, mounted.bottom, mounted.bottom + distance)
      .filter((i) => layout.boxes[i].y >= mounted.bottom)
      .sort((a, b) => layout.boxes[a].y - layout.boxes[b].y);
  }
  const bottom = (i: number) => layout.boxes[i].y + layout.boxes[i].h;
  return visible(layout, mounted.top - distance, mounted.top)
    .filter((i) => bottom(i) < mounted.top)
    .sort((a, b) => bottom(b) - bottom(a));
}
