import { type RefObject, useEffect, useEffectEvent, useState } from "react";
import type { Point } from "./crop";
import { useViewerViewport } from "./useViewerViewport";

export type ViewerMode = "fit" | "pixels" | "zoom";
type View = { mode: ViewerMode; zoomScale: number; offset: Point };

/**
 * 查看器舞台上这张图怎么摆（#735 从 Viewer.tsx 移出，图片页与订阅页的查看器共用）：适合窗口、100%、滚轮与按键缩放、
 * 平移、翻转。`natural` 是图的原始像素；换了图时由调用方重置翻转。
 */
export function useViewerGeometry(stage: RefObject<HTMLDivElement | null>, natural: { width: number; height: number }) {
  const { viewport, dpr } = useViewerViewport(stage);
  const [view, setView] = useState<View>({ mode: "fit", zoomScale: 1, offset: { x: 0, y: 0 } });
  const { mode, offset } = view;
  const setOffset = (offset: Point) => setView((prev) => ({ ...prev, offset }));
  const panBy = (dx: number, dy: number) => {
    if (!dx && !dy) return;
    setView((prev) => ({ ...prev, offset: { x: prev.offset.x + dx, y: prev.offset.y + dy } }));
  };
  const [flipped, setFlipped] = useState(false);
  const fitWidth = Math.min(
    natural.width,
    Math.floor(viewport.width * dpr),
    Math.floor((Math.floor(viewport.height * dpr) * natural.width) / natural.height),
  );
  const logicalScale = (v: View) => (v.mode === "fit" ? Math.max(1, fitWidth) / natural.width : v.zoomScale);
  const pixels = (scale: number) => {
    const width = Math.max(1, Math.round(natural.width * scale));
    return { width, height: Math.max(1, Math.round((natural.height * width) / natural.width)) };
  };
  const { width: physicalWidth, height: physicalHeight } = pixels(logicalScale(view));
  const width = physicalWidth / dpr;
  const height = physicalHeight / dpr;
  // 工具栏本身可落在部分设备像素上，起点必须相对整个窗口对齐，再换回观察层坐标。
  const left = Math.round((viewport.left + (viewport.width - width) / 2 + offset.x) * dpr) / dpr - viewport.left;
  const top = Math.round((viewport.top + (viewport.height - height) / 2 + offset.y) * dpr) / dpr - viewport.top;
  const scale = physicalWidth / natural.width;
  const reset = (next: "fit" | "pixels") => {
    setView({ mode: next, zoomScale: 1, offset: { x: 0, y: 0 } });
  };
  // 用实际显示的宽高保持指针锚点，但保留相对舞台中心的亚像素偏移，不把已对齐的 left/top 带入下一步。
  const anchored = (prev: View, next: number, x: number, y: number) => {
    const from = pixels(logicalScale(prev));
    const to = pixels(next);
    const dx = x - viewport.width / 2;
    const dy = y - viewport.height / 2;
    return {
      x: dx + (prev.offset.x - dx) * (to.width / from.width),
      y: dy + (prev.offset.y - dy) * (to.height / from.height),
    };
  };
  const zoomAt = (factor: number, x = viewport.width / 2, y = viewport.height / 2) => {
    // 一帧里也可能收到多次微滚，每次都从上一次未取整的倍率继续。
    setView((prev) => {
      const next = Math.min(32, Math.max(1 / natural.width, logicalScale(prev) * factor));
      return { mode: "zoom", zoomScale: next, offset: anchored(prev, next, x, y) };
    });
  };
  const onWheel = useEffectEvent((event: WheelEvent) => {
    const el = stage.current;
    if (!el) return;
    event.preventDefault();
    if (!event.deltaY) return;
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
      setView({ mode: "pixels", zoomScale: 1, offset: anchored(view, 1, point.x, point.y) });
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
    panBy,
    flipped,
    setFlipped,
    toggleFlip,
    physicalWidth,
    width,
    height,
    left,
    top,
    scale,
    shown,
    placed,
    manual: mode !== "fit" || offset.x !== 0 || offset.y !== 0,
    reset,
    zoomAt,
    toggleFitPixelsAt,
    stagePoint,
  };
}

export type ViewerGeometry = ReturnType<typeof useViewerGeometry>;
