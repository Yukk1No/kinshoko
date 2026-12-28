import { type ReactNode, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useViewerFlight, type Openable } from "./ViewerFlight";
import type { LocateTile } from "./tileAnchor";
import { ViewerTransitionContext } from "./viewerTransition";

/**
 * 查看器层（#1103）：页面接入查看器的地方。开合（从格子飞出、飞回格子、飞回途中跟着滚动、找不到格子时淡入淡出、
 * 飞行时墙外的界面退到背景、封住的图不露原图、减弱动效时直接开合）都在这里，页面不另写。
 *
 * 页面交出：正在看哪一项（`opened`，关上就给 null）、格子在哪（`locate`，建在共用墙上的页面用 `wallTiles`）、
 * 哪一项此刻被封住（`isSealed`），以及查看器本身（`children`，一个 `ViewerShell` 的 Adapter）。
 * 查看器在关上后留到过渡结束；画师按返回才飞回，别的关闭（图已不在、被封住）当场收掉。
 *
 * 它放在查看器要盖住的那块区域里（定位的父元素之内），通常裁在这块区域里。只看画直接返回时，先把飞行层移到窗口，再量恢复后的墙格。
 */
export function ViewerLayer<T extends Openable>({
  opened,
  locate,
  isSealed = never,
  instant = false,
  appear = false,
  scopeKey,
  children,
}: {
  opened: T | null;
  locate: LocateTile;
  isSealed?: (item: T) => boolean;
  /** 要立刻看到页面（页面藏起、捕获请求……）：不播过渡，还在播的直接到终态。 */
  instant?: boolean;
  /** 挂上时就开着的这一项也播开合（带着一件作品换到这一页来）；不给时直接显示。 */
  appear?: boolean;
  /** 一变就收掉还留着的过渡（换了浏览范围、去处，宿主撤销了这次查看）。 */
  scopeKey?: unknown;
  children: (item: T) => ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const flight = useViewerFlight({ viewing: opened, isSealed, locate, frame, instant, appear, scopeKey });
  const { attr, hideImage, onPlaced, back, stop } = flight;
  const transition = useMemo(
    () => ({ attr, hideImage, onPlaced, back, stop }),
    [attr, hideImage, onPlaced, back, stop],
  );
  const layer = (
    <div
      className="viewer-flight"
      ref={frame}
      aria-hidden="true"
      data-dim={flight.dim || undefined}
      data-window={flight.windowed || undefined}
    >
      {flight.flier}
    </div>
  );
  return (
    <>
      {flight.card && (
        <ViewerTransitionContext key={flight.session} value={transition}>
          {children(flight.card)}
        </ViewerTransitionContext>
      )}
      {flight.windowed ? createPortal(layer, document.body) : layer}
    </>
  );
}

const never = () => false;
