import { type MutableRefObject, useEffectEvent, useLayoutEffect, useRef } from "react";
import type { Region } from "../bindings/Region";
import type { Point } from "./crop";
import { stagePointerHandlers } from "./stagePointer";
import { useViewerGeometry } from "./useViewerGeometry";
import { useViewerBackground } from "./ViewerParts";
import { useViewerTransition } from "./viewerTransition";

/** 每个方向至少看得见 16 个 CSS 像素。小图或窄舞台只要求露出较短边的四分之一。 */
function barelyVisible(start: number, size: number, extent: number) {
  const visible = Math.min(start + size, extent) - Math.max(start, 0);
  return visible < Math.min(16, size / 4, extent / 4);
}

/** 框选局部（只有能钉图的查看器有）：框选的状态归 Adapter，舞台只负责把 Shift+拖动交给它。 */
export type StageCrop = {
  selecting: boolean;
  select: MutableRefObject<{ id: number; start: Point } | null>;
  setSelecting: (selecting: boolean) => void;
  setDragging: (dragging: boolean) => void;
  setCrop: (crop: Region | null) => void;
  /** 正在框选或已有选区：双击不切换缩放。 */
  holdsDoubleClick: boolean;
};

/**
 * 查看器舞台（#1106）：这张图怎么摆（适合窗口、100%、缩放、平移、翻转）、舞台上的手势、背景，以及开合期间是否藏原图。
 * Adapter 按自己读图的顺序调用（图片页先摆再读，订阅页先读出原始像素再摆），把结果整个交给 `ViewerShell`。
 *
 * 换了一项（`itemKey` 变）时取消翻转与进行中的手势；`resetZoomOnChange` 为真时也回到适合窗口
 * （订阅页换页），否则保留缩放（图片页放大对比一组图，#323）。
 */
export function useViewerStage({
  natural,
  itemKey,
  resetZoomOnChange = false,
  crop,
}: {
  natural: { width: number; height: number };
  itemKey: string;
  resetZoomOnChange?: boolean;
  crop?: StageCrop;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const geometry = useViewerGeometry(stage, natural);
  const [background, setBackground] = useViewerBackground();
  const drag = useRef<{ id: number; x: number; y: number; offset: { x: number; y: number } } | null>(null);
  const noSelect = useRef<{ id: number; start: Point } | null>(null);
  const select = crop?.select ?? noSelect;
  const transition = useViewerTransition();
  const { setFlipped, reset } = geometry;
  const resetRef = useRef(reset);
  resetRef.current = reset;
  // biome-ignore lint/correctness/useExhaustiveDependencies(itemKey): 换了一项就重置
  useLayoutEffect(() => {
    setFlipped(false);
    drag.current = null;
    select.current = null;
    if (resetZoomOnChange) resetRef.current("fit");
  }, [itemKey, setFlipped, resetZoomOnChange, select]);
  const { viewport, dpr } = geometry;
  const keepVisible = useEffectEvent(() => {
    if (!viewport.width || !viewport.height) return;
    const { left, top, width, height } = geometry;
    if (barelyVisible(left, width, viewport.width) || barelyVisible(top, height, viewport.height)) {
      drag.current = null;
      geometry.setOffset({ x: 0, y: 0 });
    }
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在换图或舞台尺寸改变后检查，平移和缩放时不拉回。
  useLayoutEffect(() => keepVisible(), [itemKey, viewport.width, viewport.height, dpr]);
  const stageProps = stagePointerHandlers({
    drag,
    select,
    selecting: crop?.selecting ?? false,
    selectable: !!crop,
    flipped: geometry.flipped,
    stagePoint: geometry.stagePoint,
    setDragging: crop?.setDragging ?? ignore,
    setSelecting: crop?.setSelecting ?? ignore,
    shown: geometry.shown,
    natural,
    setCrop: crop?.setCrop ?? ignore,
    offset: geometry.offset,
    setOffset: geometry.setOffset,
    onDoubleClick: (point) => {
      if (!crop?.holdsDoubleClick) geometry.toggleFitPixelsAt(point);
    },
  });
  return {
    ref: stage,
    geometry,
    stageProps,
    background,
    setBackground,
    /** 开合期间飞行元素正代替原图，或这一项被封住：查看区不显示原图。 */
    hideImage: transition?.hideImage ?? false,
  };
}

export type ViewerStage = ReturnType<typeof useViewerStage>;

const ignore = () => {};
