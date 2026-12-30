// Width synchronization, hold/settle reflow scheduling, scroll anchor restoration, and FLIP animations.

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { flushSync } from "react-dom";
import { remeasureScrollbar } from "../../ui/ScrollArea";
import type { Positions } from "./wallPages";
import { reducedNow } from "../../ui/reducedMotion";
import { doubleClickSettings } from "./doubleClick";
import { captureAnchor, resolveAnchor, zoomScrollTop, visible, type Anchor, type Layout } from "./layout";
import { scrollRoom, type ViewportState } from "./useWallViewport";
import { tokenEasing, tokenMs, boxRect, flipItem, type Rect } from "./motion";
import type { ScheduledReflowInput, WallSlide } from "./types";

type ScheduledEntry = ScheduledReflowInput & {
  rects: Map<string, Rect>;
  boxes: ReflowGeometry;
  at: number;
  moved?: boolean;
};

export type ReflowState = {
  beforeReflow: Map<string, Rect>;
  motions: Map<string, Animation>;
  scheduled: ScheduledEntry | null;
  activeTiming: ScheduledEntry | null;
  slideMotion: WallSlide | null;
  trayMotion: { flights: ReadonlySet<string> } | null;
  clickHoldTimer: number;
};

export type LiveGeometry = {
  layout: Layout | null;
  ids: string[];
  position: Positions;
};

type ReflowGeometry = LiveGeometry & { scrollTop: number; left: number; top: number; height: number };

export function createReflowState(): ReflowState {
  return {
    beforeReflow: new Map(),
    motions: new Map(),
    scheduled: null,
    activeTiming: null,
    slideMotion: null,
    trayMotion: null,
    clickHoldTimer: 0,
  };
}

function frame(el: HTMLElement, geometry: LiveGeometry): ReflowGeometry {
  const { left, top, height } = el.getBoundingClientRect();
  const scrollTop = el.scrollTop;
  return { ...geometry, left, top: top - scrollTop, height: height || el.clientHeight, scrollTop };
}

function visibleRects(el: HTMLElement, boxes: ReflowGeometry, motions: ReflowState["motions"], sameFrame = false) {
  const rects = new Map<string, Rect>();
  const { layout, ids, scrollTop, height } = boxes;
  // 墙正跟着侧栏滑时，隔一帧量到的位置已经不作数；同一帧里量、同一帧里排的可以相减。
  const sliding = () => el.getAnimations().some((a) => (a as CSSTransition).transitionProperty === "translate");
  if (!layout || (!sameFrame && sliding())) return rects;
  for (const i of visible(layout, scrollTop, scrollTop + height)) rects.set(ids[i], boxRect(layout.boxes[i], boxes));
  // 已在飞行中的格子须从此刻的画面续接。角标不单独测量。
  for (const [id, motion] of motions) {
    const node = (motion.effect as KeyframeEffect | null)?.target;
    if (node instanceof HTMLElement && node.dataset.wallItem === id) {
      const rect = node.getBoundingClientRect();
      if (rect.width && rect.height) rects.set(id, rect);
    }
  }
  return rects;
}

function cancelMotions(reflow: ReflowState) {
  reflow.motions.forEach((motion) => motion.cancel());
  reflow.motions.clear();
}

export function useWallReflow({
  scrollerRef,
  reflowRef,
  viewportRef,
  liveRef,
  syncMount,
  holdReflow,
  inset,
  settle,
  animateReflow,
}: {
  scrollerRef: MutableRefObject<HTMLDivElement | null>;
  reflowRef: MutableRefObject<ReflowState>;
  viewportRef: MutableRefObject<ViewportState>;
  liveRef: MutableRefObject<LiveGeometry>;
  syncMount: (el: HTMLElement) => void;
  holdReflow: boolean;
  inset: number;
  settle: WallSlide | null;
  animateReflow: boolean;
}) {
  // 量的是整块可用空间。侧栏占多少在渲染时已知，不用先画旧列再等 ResizeObserver。
  const [room, setRoom] = useState({ width: 0, height: 0 });
  // Keep the last committed merged layout even for walls with several sections.
  const committed = useRef(liveRef.current);
  const previousInset = useRef(inset);
  const offset = holdReflow ? previousInset.current : inset;
  const size = { width: Math.max(0, room.width - offset), height: room.height };

  useEffect(() => {
    const reflow = reflowRef.current;
    return () => {
      clearTimeout(reflow.clickHoldTimer);
      cancelMotions(reflow);
    };
  }, [reflowRef]);

  const prepareReflow = useCallback(
    (keepScheduled = false, moveAsUnit = false, sameFrame = false) => {
      const el = scrollerRef.current;
      if (!el) return;
      const reflow = reflowRef.current;
      const held = reflow.scheduled;
      if (keepScheduled && held) held.moved = true;
      if (!keepScheduled) reflow.scheduled = null;
      const valid = !keepScheduled && held && performance.now() - held.at < held.expiresIn ? held : null;
      const reuse = valid && !valid.moved && !reflow.motions.size && valid.boxes.scrollTop === el.scrollTop;
      const boxes = moveAsUnit || reducedNow() ? null : reuse ? valid.boxes : frame(el, committed.current);
      reflow.activeTiming = valid && boxes ? { ...valid, boxes } : null;
      reflow.beforeReflow = !boxes
        ? new Map()
        : reuse
          ? valid.rects
          : visibleRects(el, boxes, reflow.motions, sameFrame);
      cancelMotions(reflow);
    },
    [scrollerRef, reflowRef],
  );

  const scheduleReflow = useCallback(
    (timing: ScheduledReflowInput | null) => {
      const reflow = reflowRef.current;
      const el = scrollerRef.current;
      if (!timing || !el || reducedNow()) {
        reflow.scheduled = null;
        return;
      }
      const boxes = frame(el, committed.current);
      reflow.scheduled = { ...timing, boxes, rects: visibleRects(el, boxes, reflow.motions), at: performance.now() };
    },
    [scrollerRef, reflowRef],
  );

  const sync = useEffectEvent((slide: WallSlide | null = null) => {
    const el = scrollerRef.current;
    if (!el) return;
    const reflow = reflowRef.current;
    const held = holdReflow || (!slide && reflow.clickHoldTimer);
    if (!held || !room.width) {
      // 面板和墙相加后才取整，避免反向时差一个像素。
      const current = settle ? size.width : el.clientWidth;
      const width = slide ? Math.round(el.getBoundingClientRect().width + slide.by) : current;
      const height = el.clientHeight;
      if (width !== size.width) {
        prepareReflow(true, previousInset.current !== offset);
        reflow.slideMotion = slide;
      }
      if (width !== size.width || height !== size.height) setRoom({ width: width + offset, height });
    }
    viewportRef.current.scrollTop = el.scrollTop;
    syncMount(el);
  });

  // 拖动松手后只按实宽排。拖动中途已开始的过渡，剩余距离已过期。
  const target = holdReflow && !settle ? undefined : settle;
  useLayoutEffect(() => sync(target), [target]);

  // 侧栏平移时只取消旧动画，卡片已在终点。拖动详情时等松手再移。
  useLayoutEffect(() => {
    if (previousInset.current === offset) return;
    previousInset.current = offset;
    prepareReflow(true, true);
    remeasureScrollbar(scrollerRef.current!, "instant");
  }, [offset, prepareReflow, scrollerRef]);

  const resize = useEffectEvent((el: HTMLElement) => {
    // 整页藏起（`hidden`）时宽高都是 0，不是真的变窄：留着原来的排法，再显示时格子已在原位。
    if (room.width && !el.clientWidth && !el.clientHeight) return;
    if (settle && !holdReflow && el.clientHeight === size.height && el.scrollTop === viewportRef.current.scrollTop)
      return;
    flushSync(sync);
  });
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => resize(el));
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollerRef]);

  const holdForDoubleClick = useCallback(() => {
    const reflow = reflowRef.current;
    clearTimeout(reflow.clickHoldTimer);
    reflow.clickHoldTimer = window.setTimeout(() => {
      reflow.clickHoldTimer = 0;
      sync();
    }, doubleClickSettings().intervalMs);
  }, [reflowRef]);

  const applyAfterLayout = useCallback(
    ({
      layout,
      ids,
      itemCount,
      hasMore,
      anchorStorageKey,
      keepAnchor = true,
      saveMappedAnchor,
      onPostSync,
    }: {
      layout: Layout;
      ids: string[];
      itemCount: number;
      hasMore: boolean;
      anchorStorageKey: string | null;
      /** False drops the anchor once applied (walls that do not recapture it while scrolling). */
      keepAnchor?: boolean;
      saveMappedAnchor: (key: string, anchor: Anchor | null) => void;
      onPostSync?: (el: HTMLElement) => void;
    }) => {
      const el = scrollerRef.current;
      const reflow = reflowRef.current;
      const vp = viewportRef.current;
      if (!el || !size.width) return;

      committed.current = { layout, ids, position: liveRef.current.position };
      const { beforeReflow: from, activeTiming: scheduled, trayMotion: trayed } = reflow;
      const slide = reflow.slideMotion?.motion;
      const fromBoxes = scheduled?.boxes;
      reflow.trayMotion = null;
      reflow.slideMotion = null;
      if (from.size) reflow.beforeReflow = new Map();
      reflow.activeTiming = null;
      // Tray motion still needs the anchor on walls without regular reflow.
      const anchor = animateReflow || trayed;
      if (!anchor) vp.scrollTop = el.scrollTop;
      else if (!itemCount) return;
      else {
        const pin = vp.zoomPin;
        vp.zoomPin = null;
        const pinned = pin && committed.current.position.get(pin.id);
        let top: number | null;
        if (pin && pinned != null) {
          top = zoomScrollTop(layout, pinned, pin.pointerY, el.clientHeight - scrollRoom(el));
          vp.anchor = captureAnchor(layout, ids, top, el.clientHeight);
          if (anchorStorageKey) saveMappedAnchor(anchorStorageKey, vp.anchor);
        } else {
          top = resolveAnchor(layout, ids, vp.anchor);
        }
        if (top !== null && Math.abs(el.scrollTop - top) > 0.5) {
          el.scrollTop = top;
          vp.settledTop = el.scrollTop;
        }
        if (top !== null || !vp.anchor || !hasMore) vp.restoring = false;
        if (!keepAnchor) vp.anchor = null;
      }

      syncMount(el);
      onPostSync?.(el);

      if (!anchor || (!from.size && !fromBoxes) || reducedNow()) return;
      const style = trayed ? getComputedStyle(document.documentElement) : undefined;
      const timing: KeyframeAnimationOptions =
        slide?.effect?.getTiming() ??
        (scheduled
          ? {
              duration: scheduled.duration,
              delay: Math.max(0, scheduled.at + scheduled.delay - performance.now()),
              easing: scheduled.easing,
              fill: scheduled.fill ?? "backwards",
            }
          : trayed
            ? { duration: tokenMs("--t-slow", style), easing: tokenEasing("--ease", style) }
            : { duration: 200, easing: "cubic-bezier(0.2,0.8,0.2,1)" });
      // A zero-duration flight must not leave a moving target for the next interaction.
      if (timing.duration === 0 && !timing.delay) return;
      const flight = trayed && { ...timing, easing: tokenEasing("--spring", style) };

      const origin = frame(el, committed.current);
      for (const node of el.querySelectorAll<HTMLElement>("[data-wall-item]")) {
        const id = node.dataset.wallItem!;
        const i = origin.position.get(id);
        if (i === undefined) continue;
        let old = from.get(id);
        if (!old && fromBoxes) {
          const index = fromBoxes.position.get(id);
          if (index !== undefined && fromBoxes.layout) old = boxRect(fromBoxes.layout.boxes[index], fromBoxes);
        }
        if (!old) continue;
        const own = flight && trayed.flights.has(id) ? flight : timing;
        flipItem(node, old, boxRect(layout.boxes[i], origin), own, reflow.motions, slide?.startTime);
      }
    },
    [animateReflow, scrollerRef, reflowRef, viewportRef, size.width, syncMount, liveRef],
  );

  const shifted = previousInset.current !== offset;
  return { size, shifted, prepareReflow, scheduleReflow, holdForDoubleClick, applyAfterLayout };
}
