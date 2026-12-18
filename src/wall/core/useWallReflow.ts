// Width synchronization, hold/settle reflow scheduling, scroll anchor restoration, and FLIP animations.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { flushSync } from "react-dom";
import { reducedNow } from "../../ui/reducedMotion";
import { doubleClickSettings } from "./doubleClick";
import { captureAnchor, resolveAnchor, zoomScrollTop, type Anchor, type Layout } from "./layout";
import { scrollRoom } from "./useWallViewport";
import { tokenEasing, tokenMs } from "./motion";
import type { ScheduledReflowInput, WallSlide } from "./types";
import type { ViewportState } from "./useWallViewport";

type ScheduledEntry = ScheduledReflowInput & {
  rects: Map<string, DOMRect>;
  boxes: ReflowGeometry;
  at: number;
  moved?: boolean;
};

export type ReflowState = {
  beforeReflow: Map<string, DOMRect>;
  beforeBoxes: ReflowGeometry | null;
  motions: Map<string, Animation>;
  scheduled: ScheduledEntry | null;
  activeTiming: ScheduledEntry | null;
  slideMotion: WallSlide | null;
  trayMotion: { flights: ReadonlySet<string> } | null;
  layoutWidth: number;
  clickHoldUntil: number;
  clickHoldTimer: number;
};

export type LiveGeometry = {
  layout: Layout | null;
  ids: string[];
  position: ReadonlyMap<string, number>;
};

type ReflowGeometry = { geometry: LiveGeometry; scrollTop: number };

export function createReflowState(): ReflowState {
  return {
    beforeReflow: new Map(),
    beforeBoxes: null,
    motions: new Map(),
    scheduled: null,
    activeTiming: null,
    slideMotion: null,
    trayMotion: null,
    layoutWidth: 0,
    clickHoldUntil: 0,
    clickHoldTimer: 0,
  };
}

function measureVisibleItems(el: HTMLElement): Map<string, DOMRect> {
  const viewport = el.getBoundingClientRect();
  const measured = new Map<string, DOMRect>();
  el.querySelectorAll<HTMLElement>("[data-wall-item]").forEach((node) => {
    const id = node.dataset.wallItem;
    if (!id) return;
    const rect = node.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && rect.bottom >= viewport.top && rect.top <= viewport.bottom) {
      measured.set(id, rect);
    }
  });
  return measured;
}

export function useWallReflow({
  scrollerRef,
  reflowRef,
  viewportRef,
  liveRef,
  syncMount,
  holdReflow,
  settle,
  animateReflow,
}: {
  scrollerRef: MutableRefObject<HTMLDivElement | null>;
  reflowRef: MutableRefObject<ReflowState>;
  viewportRef: MutableRefObject<ViewportState>;
  liveRef: MutableRefObject<LiveGeometry>;
  syncMount: (el: HTMLElement) => void;
  holdReflow: boolean;
  settle: WallSlide | null;
  animateReflow: boolean;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const viewportHeightRef = useRef(0);
  const holdingRef = useRef(holdReflow || !!settle);
  holdingRef.current = holdReflow || !!settle;
  const holdReflowOnlyRef = useRef(holdReflow);
  holdReflowOnlyRef.current = holdReflow;
  /** 面板滑动中（不是拖动面板边缘）：墙已按终点宽度排好，中途只变宽的尺寸报告没有要同步的。 */
  const slidingRef = useRef(false);
  slidingRef.current = !!settle && !holdReflow;

  useEffect(() => {
    const reflow = reflowRef.current;
    return () => {
      clearTimeout(reflow.clickHoldTimer);
      reflow.motions.forEach((motion) => motion.cancel());
      reflow.motions.clear();
    };
  }, [reflowRef]);

  const prepareReflow = useCallback(
    (keepScheduled = false, moveAsUnit = false) => {
      const el = scrollerRef.current;
      if (!el) return;
      const reflow = reflowRef.current;
      const measured = moveAsUnit ? new Map<string, DOMRect>() : measureVisibleItems(el);
      const moving = reflow.motions.size > 0;
      reflow.motions.forEach((motion) => motion.cancel());
      reflow.motions.clear();
      const held = reflow.scheduled;
      if (keepScheduled) {
        if (held) held.moved = true;
        reflow.activeTiming = null;
        reflow.beforeReflow = measured;
        reflow.beforeBoxes = null;
        return;
      }
      reflow.scheduled = null;
      const valid = held && performance.now() - held.at < held.expiresIn ? held : null;
      reflow.activeTiming = valid;
      // Scrolling changes viewport rects without changing the layout or the scheduled timing.
      if (valid && (valid.moved || moving || valid.boxes.scrollTop !== el.scrollTop)) {
        reflow.beforeReflow = measured;
        reflow.beforeBoxes = { geometry: liveRef.current, scrollTop: el.scrollTop };
        return;
      }
      reflow.beforeReflow = valid ? valid.rects : measured;
      reflow.beforeBoxes = valid ? valid.boxes : null;
    },
    [scrollerRef, reflowRef, liveRef],
  );

  const scheduleReflow = useCallback(
    (timing: ScheduledReflowInput | null) => {
      const reflow = reflowRef.current;
      if (!timing) {
        reflow.scheduled = null;
        return;
      }
      const el = scrollerRef.current;
      reflow.scheduled = {
        ...timing,
        rects: el ? measureVisibleItems(el) : new Map(),
        boxes: { geometry: liveRef.current, scrollTop: el?.scrollTop ?? 0 },
        at: performance.now(),
      };
    },
    [scrollerRef, reflowRef, liveRef],
  );

  const syncWidthRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const sync = () => {
      const reflow = reflowRef.current;
      const held = holdingRef.current || performance.now() < reflow.clickHoldUntil;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if ((!held || !reflow.layoutWidth) && (w !== reflow.layoutWidth || h !== viewportHeightRef.current)) {
        if (w !== reflow.layoutWidth) prepareReflow(true);
        reflow.layoutWidth = w;
        viewportHeightRef.current = h;
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
      viewportRef.current.scrollTop = el.scrollTop;
      syncMount(el);
    };
    syncWidthRef.current = sync;
    sync();
    // 面板滑动的每一帧都报一次尺寸：高度没变、滚动也已同步过（onScroll 与 sync 都记在 viewportRef）时，
    // sync 既不重排（宽度被 settle 压着）也不改挂载窗口，跳过这次同步提交。高度或滚动变了照常同步；
    // 结束时由 still 那一步按实际宽度校正。高度只比上一次报告时的值，不碰 layoutWidth 与 viewportHeightRef：
    // 它们在压着时故意不跟，结束校正靠它们。
    let seenHeight = el.clientHeight;
    const ro = new ResizeObserver(() => {
      const height = el.clientHeight;
      const widthOnly = height === seenHeight && el.scrollTop === viewportRef.current.scrollTop;
      seenHeight = height;
      if (widthOnly && slidingRef.current) return;
      flushSync(sync);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollerRef, reflowRef, viewportRef, prepareReflow, syncMount]);

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    const reflow = reflowRef.current;
    if (!settle || holdReflowOnlyRef.current || !el || !reflow.layoutWidth) return;
    const target = Math.round(el.clientWidth + settle.by);
    if (target <= 0 || target === reflow.layoutWidth) return;
    prepareReflow(true, settle.moveAsUnit);
    reflow.slideMotion = settle;
    reflow.layoutWidth = target;
    setSize((prev) => ({ width: target, height: prev.height || el.clientHeight }));
  }, [settle, scrollerRef, reflowRef, prepareReflow]);

  const still = !holdReflow && !settle;
  useLayoutEffect(() => {
    if (still) syncWidthRef.current();
  }, [still]);

  const holdForDoubleClick = useCallback(() => {
    const reflow = reflowRef.current;
    const wait = doubleClickSettings().intervalMs;
    reflow.clickHoldUntil = performance.now() + wait;
    clearTimeout(reflow.clickHoldTimer);
    reflow.clickHoldTimer = window.setTimeout(() => {
      reflow.clickHoldUntil = 0;
      if (!holdingRef.current) syncWidthRef.current();
    }, wait);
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

      // A wall without reflow motion still animates tray opening and closing, so the tray reads as the same
      // gesture on both walls and the anchored card stays where it was on screen.
      if (!animateReflow && !reflow.trayMotion) {
        reflow.trayMotion = null;
        reflow.slideMotion = null;
        reflow.beforeReflow = new Map();
        reflow.activeTiming = null;
        reflow.beforeBoxes = null;
        vp.scrollTop = el.scrollTop;
        syncMount(el);
        onPostSync?.(el);
        return;
      }

      if (!itemCount) return;

      const pin = vp.zoomPin;
      vp.zoomPin = null;
      const pinned = pin ? ids.indexOf(pin.id) : -1;
      let top: number | null;
      if (pinned >= 0) {
        top = zoomScrollTop(layout, pinned, pin!.pointerY, el.clientHeight - scrollRoom(el));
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

      const from = reflow.beforeReflow;
      const scheduled = reflow.activeTiming;
      const fromBoxes = reflow.beforeBoxes;
      const slide = reflow.slideMotion;
      const trayed = reflow.trayMotion;
      reflow.trayMotion = null;
      reflow.slideMotion = null;
      reflow.beforeReflow = new Map();
      reflow.activeTiming = null;
      reflow.beforeBoxes = null;

      const derive = (id: string, next: DOMRect) => {
        const oldIndex = fromBoxes?.geometry.position.get(id);
        const prev = oldIndex === undefined ? undefined : fromBoxes?.geometry.layout?.boxes[oldIndex];
        const i = liveRef.current.position.get(id);
        const cur = i === undefined ? undefined : layout.boxes[i];
        if (!prev || !cur || !cur.w || !cur.h) return undefined;
        return new DOMRect(
          next.left + prev.x - cur.x,
          next.top + (prev.y - fromBoxes!.scrollTop) - (cur.y - el.scrollTop),
          (next.width * prev.w) / cur.w,
          (next.height * prev.h) / cur.h,
        );
      };

      // Phase 1 (DOM reads only): mount window sync and collect bounding rects before starting any animations (#176).
      syncMount(el);
      onPostSync?.(el);

      const timing: KeyframeAnimationOptions = slide
        ? { duration: slide.duration, easing: slide.easing }
        : scheduled
          ? {
              duration: scheduled.duration,
              delay: Math.max(0, scheduled.at + scheduled.delay - performance.now()),
              easing: scheduled.easing,
              fill: scheduled.fill ?? "backwards",
            }
          : trayed
            ? { duration: tokenMs("--t-slow"), easing: tokenEasing("--ease") }
            : { duration: 200, easing: "cubic-bezier(0.2,0.8,0.2,1)" };
      const flight: KeyframeAnimationOptions | null = trayed ? { ...timing, easing: tokenEasing("--spring") } : null;

      if ((from.size || fromBoxes) && !reducedNow()) {
        const targets: { id: string; node: HTMLElement; old: DOMRect; next: DOMRect }[] = [];
        el.querySelectorAll<HTMLElement>("[data-wall-item]").forEach((node) => {
          const id = node.dataset.wallItem;
          if (!id) return;
          // 没有起点的卡片（开始前不在视口里，又没有旧排版可推）不起动画，不必再量一次。
          if (!fromBoxes && !from.has(id)) return;
          const next = node.getBoundingClientRect();
          const old = from.get(id) ?? derive(id, next);
          if (old) targets.push({ id, node, old, next });
        });

        // Phase 2 (DOM writes only): start item and sibling badge animations without reading scrollTop/layout again.
        for (const { id, node, old, next } of targets) {
          if (!next.width || !next.height) continue;
          if (
            Math.abs(old.left - next.left) < 0.5 &&
            Math.abs(old.top - next.top) < 0.5 &&
            Math.abs(old.width - next.width) < 0.5 &&
            Math.abs(old.height - next.height) < 0.5
          ) {
            continue;
          }
          const own = flight && trayed!.flights.has(id) ? flight : timing;
          const motion = node.animate(
            [
              {
                transform: `translate(${old.left - next.left}px, ${old.top - next.top}px) scale(${old.width / next.width}, ${old.height / next.height})`,
              },
              { transform: "none" },
            ],
            own,
          );
          if (slide?.startTime != null) motion.startTime = slide.startTime;
          reflow.motions.set(id, motion);
          motion.onfinish = () => reflow.motions.delete(id);

          for (
            let sibling = node.nextElementSibling;
            sibling instanceof HTMLElement && sibling.dataset.wallItem === undefined;
            sibling = sibling.nextElementSibling
          ) {
            const corner = sibling.dataset.wallBadge;
            if (corner !== "top-start" && corner !== "bottom-end") continue;
            const keyframes =
              corner === "bottom-end"
                ? [
                    {
                      transform: `translate(${old.right - next.right}px, ${old.bottom - next.bottom}px) translate(-100%, -100%)`,
                    },
                    { transform: "translate(-100%, -100%)" },
                  ]
                : [
                    { transform: `translate(${old.left - next.left}px, ${old.top - next.top}px)` },
                    { transform: "none" },
                  ];
            const badgeMotion = sibling.animate(keyframes, own);
            if (slide?.startTime != null) badgeMotion.startTime = slide.startTime;
            const key = `${id}\n${sibling.className}`;
            reflow.motions.set(key, badgeMotion);
            badgeMotion.onfinish = () => reflow.motions.delete(key);
          }
        }
      }
    },
    [animateReflow, scrollerRef, reflowRef, viewportRef, size.width, syncMount, liveRef],
  );

  return { size, prepareReflow, scheduleReflow, holdForDoubleClick, applyAfterLayout };
}
