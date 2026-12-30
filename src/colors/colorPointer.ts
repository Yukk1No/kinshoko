import type { PointerEvent } from "react";

type Origin = { left: number; top: number };
export type DragStart = Origin & { moved: boolean };

export const dragStart = ({ clientX: left, clientY: top }: PointerEvent): DragStart => ({ left, top, moved: false });

export const offset = ({ clientX, clientY }: PointerEvent, { left, top }: Origin) => ({
  x: clientX - left,
  y: clientY - top,
});

// Once dragging, coming back within four pixels still moves the color.
export function dragOffset(event: PointerEvent, start: DragStart) {
  const point = offset(event, start);
  return start.moved || Math.hypot(point.x, point.y) >= 4 ? point : null;
}
