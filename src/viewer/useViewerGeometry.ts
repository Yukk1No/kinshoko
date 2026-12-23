import { type RefObject, useEffect, useEffectEvent, useState } from "react";
import type { Point } from "./crop";
import { useViewerViewport } from "./useViewerViewport";

export type ViewerMode = "fit" | "pixels" | "zoom";

/**
 * 查看器舞台上这张图怎么摆（#735 从 Viewer.tsx 移出，图片页与订阅页的查看器共用）：适合窗口、100%、滚轮与按键缩放、
 * 平移、翻转。`natural` 是图的原始像素；换了图时由调用方重置翻转。
 */
export function useViewerGeometry(stage: RefObject<HTMLDivElement | null>, natural: { width: number; height: number }) {
  const { viewport, dpr } = useViewerViewport(stage);
  const [mode, setMode] = useState<ViewerMode>("fit");
  const [zoomScale, setZoomScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [flipped, setFlipped] = useState(false);
  const fitWidth = Math.min(
    natural.width,
    Math.floor(viewport.width * dpr),
    Math.floor((Math.floor(viewport.height * dpr) * natural.width) / natural.height),
  );
  const physicalWidth = Math.max(
    1,
    mode === "fit" ? fitWidth : Math.round(natural.width * (mode === "pixels" ? 1 : zoomScale)),
  );
  const physicalHeight = Math.max(1, Math.round((natural.height * physicalWidth) / natural.width));
  const width = physicalWidth / dpr;
  const height = physicalHeight / dpr;
  // 工具栏本身可落在部分设备像素上，起点必须相对整个窗口对齐，再换回观察层坐标。
  const left = Math.round((viewport.left + (viewport.width - width) / 2 + offset.x) * dpr) / dpr - viewport.left;
  const top = Math.round((viewport.top + (viewport.height - height) / 2 + offset.y) * dpr) / dpr - viewport.top;
  const scale = physicalWidth / natural.width;
  const fitScale = fitWidth / natural.width;
  const canPan =
    viewport.width > 0 &&
    viewport.height > 0 &&
    (scale > fitScale + 1e-4 || width > viewport.width + 0.5 || height > viewport.height + 0.5);
  const reset = (next: "fit" | "pixels") => {
    setMode(next);
    setOffset({ x: 0, y: 0 });
  };
  const panBy = (dx: number, dy: number) => {
    setOffset((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
  };
  const zoomAt = (factor: number, x = viewport.width / 2, y = viewport.height / 2) => {
    const next = Math.min(32, Math.max(1 / natural.width, scale * factor));
    const nextWidth = Math.max(1, Math.round(natural.width * next));
    const nextHeight = Math.max(1, Math.round((natural.height * nextWidth) / natural.width));
    setMode("zoom");
    setZoomScale(next);
    setOffset({
      x: x - ((x - left) / width) * (nextWidth / dpr) - (viewport.width - nextWidth / dpr) / 2,
      y: y - ((y - top) / height) * (nextHeight / dpr) - (viewport.height - nextHeight / dpr) / 2,
    });
  };
  const onWheel = useEffectEvent((event: WheelEvent) => {
    const el = stage.current;
    if (!el) return;
    event.preventDefault();
    const rect = el.getBoundingClientRect();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.height : 1;
    zoomAt(
      Math.exp(-Math.max(-600, Math.min(600, event.deltaY * unit)) * 0.002),
      event.clientX - rect.left,
      event.clientY - rect.top,
    );
  });
  useEffect(() => {
    const el = stage.current!;
    const wheel = (event: WheelEvent) => onWheel(event);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [stage]);
  /** 双击：适合窗口时以双击点为中心换成 100%，否则回到适合窗口。 */
  const toggleFitPixelsAt = (point: Point) => {
    if (mode === "fit") {
      const nextWidth = natural.width;
      const nextHeight = natural.height;
      setMode("pixels");
      setOffset({
        x: point.x - ((point.x - left) / width) * (nextWidth / dpr) - (viewport.width - nextWidth / dpr) / 2,
        y: point.y - ((point.y - top) / height) * (nextHeight / dpr) - (viewport.height - nextHeight / dpr) / 2,
      });
    } else {
      reset("fit");
    }
  };
  const toggleFlip = () => setFlipped((on) => !on);
  const shown = { left, top, width, height };
  const placed = {
    width,
    height,
    left: 0,
    top: 0,
    transform: flipped ? `translate(${left}px, ${top}px) scaleX(-1)` : `translate(${left}px, ${top}px)`,
  };
  /** 舞台上的点（CSS 像素）。 */
  const stagePoint = (e: { clientX: number; clientY: number }): Point => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  return {
    viewport,
    dpr,
    mode,
    offset,
    setOffset,
    flipped,
    setFlipped,
    toggleFlip,
    physicalWidth,
    width,
    height,
    left,
    top,
    scale,
    canPan,
    shown,
    placed,
    manual: mode !== "fit" || offset.x !== 0 || offset.y !== 0,
    reset,
    panBy,
    zoomAt,
    toggleFitPixelsAt,
    stagePoint,
  };
}

export type ViewerGeometry = ReturnType<typeof useViewerGeometry>;
