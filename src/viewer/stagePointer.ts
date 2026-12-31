import { type MouseEvent, type MutableRefObject, type PointerEvent } from "react";
import type { Region } from "../bindings/Region";
import { cropFromDrag, type Point } from "./crop";

// 舞台上的指针手势（拖动平移、Shift+拖动框选、双击切换缩放），原样从 Viewer.tsx 移出。

type Args = {
  drag: MutableRefObject<{ id: number; x: number; y: number } | null>;
  select: MutableRefObject<{ id: number; start: Point } | null>;
  selecting: boolean;
  /** 能不能 Shift+拖动框选（订阅页的查看器不能钉图，没有框选）。 */
  selectable?: boolean;
  flipped?: boolean;
  stagePoint: (e: { clientX: number; clientY: number }) => Point;
  setDragging: (dragging: boolean) => void;
  setSelecting: (selecting: boolean) => void;
  shown: Parameters<typeof cropFromDrag>[2];
  natural: Parameters<typeof cropFromDrag>[3];
  setCrop: (crop: Region | null) => void;
  panBy: (dx: number, dy: number) => void;
  onDoubleClick?: (point: Point) => void;
};

const isStageGesture = ({ target, currentTarget }: MouseEvent<HTMLDivElement>) =>
  target instanceof Element && currentTarget.contains(target) && !target.closest("button, .k-dock");

export function stagePointerHandlers({
  drag,
  select,
  selecting,
  selectable = true,
  flipped = false,
  stagePoint,
  setDragging,
  setSelecting,
  shown,
  natural,
  setCrop,
  panBy,
  onDoubleClick,
}: Args) {
  const cancel = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
    if (select.current?.id === e.pointerId) {
      select.current = null;
      setDragging(false);
    }
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || drag.current || select.current || !isStageGesture(e)) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      // 平移和框选都把按键交还给查看器，不能再次触发刚点过的工具按钮。
      e.currentTarget.closest<HTMLElement>(".viewer")?.focus({ preventScroll: true });
      if (selectable && (e.shiftKey || selecting)) {
        setCrop(null);
        select.current = { id: e.pointerId, start: stagePoint(e) };
        setDragging(true);
        return;
      }
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const s = select.current;
      if (s && s.id === e.pointerId) {
        setCrop(cropFromDrag(s.start, stagePoint(e), shown, natural, flipped));
        return;
      }
      const start = drag.current;
      if (!start || start.id !== e.pointerId) return;
      panBy(e.clientX - start.x, e.clientY - start.y);
      start.x = e.clientX;
      start.y = e.clientY;
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      if (drag.current?.id === e.pointerId) drag.current = null;
      if (select.current?.id === e.pointerId) {
        select.current = null;
        setSelecting(false);
        setDragging(false);
      }
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onDoubleClick: (e: MouseEvent<HTMLDivElement>) => {
      if (selecting || !isStageGesture(e)) return;
      onDoubleClick?.(stagePoint(e));
    },
  };
}
