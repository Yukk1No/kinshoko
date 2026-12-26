// Width synchronization, hold/settle reflow scheduling, scroll anchor restoration, and FLIP animations.

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { flushSync } from "react-dom";
import { remeasureScrollbar } from "../../ui/ScrollArea";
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
    clickHoldTimer: 0,
  };
}

function measureVisibleItems(el: HTMLElement): Map<string, DOMRect> {
  const measured = new Map<string, DOMRect>();
  // 侧栏还在滑时打开详情，屏幕上的位置仍在变，不能用作单张图片的动画起点。
  if (el.getAnimations().some((a) => (a as CSSTransition).transitionProperty === "translate")) return measured;
  const viewport = el.getBoundingClientRect();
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
  const previousInset = useRef(inset);
  const offset = holdReflow ? previousInset.current : inset;
  const size = { width: Math.max(0, room.width - offset), height: room.height };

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
      const slide = reflow.slideMotion?.motion;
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
            ? { duration: tokenMs("--t-slow"), easing: tokenEasing("--ease") }
            : { duration: 200, easing: "cubic-bezier(0.2,0.8,0.2,1)" });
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

  const shifted = previousInset.current !== offset;
  return { size, shifted, prepareReflow, scheduleReflow, holdForDoubleClick, applyAfterLayout };
}
