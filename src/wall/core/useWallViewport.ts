// Mount window virtualization, scroll anchor persistence, smooth wheel, Ctrl+wheel zoom, and section/end edge triggers.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject, UIEvent } from "react";
import { flushSync } from "react-dom";
import { cardAt, captureAnchor, type Anchor, type Layout, type SectionLayout } from "./layout";
import { MOUNT_CHUNK, mountWindow, type MountWindow } from "./mountWindow";
import { createSmoothWheel } from "./smoothWheel";
import { SAVE_ANCHOR_MS, SCROLLING_MS } from "./types";
import { createNotchCounter, zoomDensity, ZOOM_COMMIT_MS } from "./zoom";

export type ViewportState = {
  mountWindow: MountWindow | null;
  scrollTop: number;
  scrollDirection: 1 | -1;
  anchor: Anchor | null;
  loadedAnchorKey: string | null | undefined;
  settledTop: number | null;
  restoring: boolean;
  scrollingTimer: number;
  pendingSave: { key: string; anchor: Anchor | null; timer: number } | null;
  reportedSection: string | undefined;
  nearEndFor: { sectionsRef: unknown; totalHeight: number; hasMore: boolean } | null;
  smoothWheel: ReturnType<typeof createSmoothWheel> | null;
  zoom: {
    value: number | null;
    timer: number;
    count: ReturnType<typeof createNotchCounter>;
    pin: { id: string; x: number; y: number } | null;
  };
  zoomPin: { id: string; pointerY: number } | null;
};

export function loadStoredAnchor(key: string): Anchor | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (!("id" in value) || !("delta" in value)) return null;
    const { id, delta } = value;
    if (typeof id !== "string" || id.length === 0 || typeof delta !== "number" || !Number.isFinite(delta)) return null;
    return { id, delta };
  } catch {
    return null;
  }
}

export function saveStoredAnchor(key: string, anchor: Anchor | null) {
  try {
    if (anchor) localStorage.setItem(key, JSON.stringify(anchor));
  } catch {
    // 忽略失败：本地存储不可用时不阻塞滚动恢复
  }
}

/** A newer scroll or jump may have replaced the location while pages were loading. */
export function discardStoredAnchor(key: string, expected: Anchor) {
  const stored = loadStoredAnchor(key);
  if (stored?.id !== expected.id || stored.delta !== expected.delta) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // 忽略失败：本地存储可能只读，清理旧位置失败不应阻塞图片墙显示。
  }
}

/** The scroll room a caller leaves past the canvas, such as for controls floating over the wall's bottom edge. */
export function scrollRoom(el: HTMLElement): number {
  return parseFloat(getComputedStyle(el).paddingBottom) || 0;
}

export function createViewportState(anchorStorageKey: string | null): ViewportState {
  return {
    mountWindow: null,
    scrollTop: 0,
    scrollDirection: 1,
    anchor: anchorStorageKey ? loadStoredAnchor(anchorStorageKey) : null,
    loadedAnchorKey: anchorStorageKey,
    settledTop: null,
    restoring: true,
    scrollingTimer: 0,
    pendingSave: null,
    reportedSection: undefined,
    nearEndFor: null,
    smoothWheel: null,
    zoom: { value: null, timer: 0, count: createNotchCounter(), pin: null },
    zoomPin: null,
  };
}

export type LiveViewportSnapshot = {
  layout: Layout | null;
  ids: string[];
  sections: SectionLayout[];
  sectionsInput: unknown;
  totalHeight: number;
  viewportHeight: number;
  width: number;
  density: number;
  previewDensity: number | null;
  hasMore: boolean;
  nearEndOffset: number;
  anchorStorageKey: string | null;
  singleSection: boolean;
};

export function useWallViewport({
  scrollerRef,
  viewportRef,
  liveViewportRef,
  overscan,
  prioritizeScrollLanding,
  smoothWheelEnabled,
  zoomable,
  anchorStorageKey,
  mapStoredAnchor,
  onDensityPreview,
  onDensityCommit,
  onNearEnd,
  onTopSectionChange,
  prepareReflow,
  setPreviewDensity,
}: {
  scrollerRef: MutableRefObject<HTMLDivElement | null>;
  viewportRef: MutableRefObject<ViewportState>;
  liveViewportRef: MutableRefObject<LiveViewportSnapshot>;
  overscan: number;
  prioritizeScrollLanding: boolean;
  smoothWheelEnabled: boolean;
  zoomable: boolean;
  anchorStorageKey: string | null;
  mapStoredAnchor?: (anchor: Anchor | null) => Anchor | null;
  onDensityPreview?: (value: number | null) => void;
  onDensityCommit?: (value: number) => void;
  onNearEnd?: () => void;
  onTopSectionChange?: (key: string) => void;
  prepareReflow: (keepScheduled?: boolean) => void;
  setPreviewDensity: (value: number | null) => void;
}) {
  const [mount, setMount] = useState<MountWindow>({ top: 0, bottom: 0 });
  const landing = useRef(false);
  const callbacksRef = useRef({
    mapStoredAnchor,
    onDensityPreview,
    onDensityCommit,
    onNearEnd,
    onTopSectionChange,
  });
  callbacksRef.current = {
    mapStoredAnchor,
    onDensityPreview,
    onDensityCommit,
    onNearEnd,
    onTopSectionChange,
  };

  if (viewportRef.current.loadedAnchorKey !== anchorStorageKey) {
    viewportRef.current.loadedAnchorKey = anchorStorageKey;
    viewportRef.current.anchor = anchorStorageKey ? loadStoredAnchor(anchorStorageKey) : null;
  }

  const mountAt = useCallback(
    (top: number, height: number) => {
      const previous = viewportRef.current.mountWindow;
      if (landing.current && previous && previous.top <= top && previous.bottom >= top + height) return previous;
      return mountWindow(previous, top, height, landing.current ? Math.min(MOUNT_CHUNK, overscan) : overscan);
    },
    [overscan, viewportRef],
  );
  const syncMount = useCallback(
    (el: HTMLElement) => {
      const next = mountAt(el.scrollTop, el.clientHeight);
      if (next === viewportRef.current.mountWindow) return false;
      viewportRef.current.mountWindow = next;
      setMount(next);
      return true;
    },
    [mountAt, viewportRef],
  );

  const mappedAnchor = useCallback((anchor: Anchor | null) => {
    const map = callbacksRef.current.mapStoredAnchor;
    return map ? map(anchor) : anchor;
  }, []);

  const takePending = useCallback(() => {
    const vp = viewportRef.current;
    const pending = vp.pendingSave;
    if (pending) clearTimeout(pending.timer);
    vp.pendingSave = null;
    return pending;
  }, [viewportRef]);

  const saveMappedAnchor = useCallback(
    (key: string, anchor: Anchor | null) => {
      takePending();
      saveStoredAnchor(key, mappedAnchor(anchor));
    },
    [mappedAnchor, takePending],
  );

  const flushSave = useCallback(() => {
    const pending = takePending();
    if (pending) saveStoredAnchor(pending.key, pending.anchor);
  }, [takePending]);

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    return () => {
      vp.smoothWheel?.stop();
      if (vp.pendingSave?.key === anchorStorageKey) flushSave();
    };
  }, [anchorStorageKey, flushSave, viewportRef]);

  useEffect(() => {
    const vp = viewportRef.current;
    window.addEventListener("pagehide", flushSave);
    return () => {
      clearTimeout(vp.scrollingTimer);
      window.removeEventListener("pagehide", flushSave);
      flushSave();
    };
  }, [flushSave, viewportRef]);

  const checkEdges = useCallback(
    (top: number, viewportHeight: number) => {
      const live = liveViewportRef.current;
      if (!live.width || !live.viewportHeight) return;
      const vp = viewportRef.current;
      const { onTopSectionChange: onSection, onNearEnd: nearEnd } = callbacksRef.current;
      if (onSection && live.sections.length > 0) {
        const topSection = live.sections.findLast((s) => s.top <= top + 1)?.key ?? live.sections[0]?.key;
        if (topSection && topSection !== vp.reportedSection) {
          vp.reportedSection = topSection;
          onSection(topSection);
        }
      }
      if (!nearEnd || !live.hasMore || !viewportHeight) return;
      if (live.totalHeight - (top + viewportHeight) >= live.nearEndOffset) {
        vp.nearEndFor = null;
        return;
      }
      if (
        !vp.nearEndFor ||
        vp.nearEndFor.sectionsRef !== live.sectionsInput ||
        vp.nearEndFor.totalHeight !== live.totalHeight ||
        !vp.nearEndFor.hasMore
      ) {
        vp.nearEndFor = {
          sectionsRef: live.sectionsInput,
          totalHeight: live.totalHeight,
          hasMore: live.hasMore,
        };
        nearEnd();
      }
    },
    [liveViewportRef, viewportRef],
  );

  const onScroll = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      const vp = viewportRef.current;
      const top = el.scrollTop;
      const before = vp.scrollTop;
      vp.scrollTop = top;
      checkEdges(top, el.clientHeight);
      // 排图时已经按锚点挂载过。浏览器补发的滚动事件无需重设悬停和预取方向。
      if (vp.settledTop !== null && Math.abs(top - vp.settledTop) < 1) return;
      if (top !== before) vp.scrollDirection = top > before ? 1 : -1;
      const previous = vp.mountWindow;
      if (prioritizeScrollLanding && previous && (top >= previous.bottom || top + el.clientHeight <= previous.top)) {
        landing.current = true;
      }
      syncMount(el);
      el.dataset.scrolling = "";
      clearTimeout(vp.scrollingTimer);
      vp.scrollingTimer = window.setTimeout(() => {
        delete el.dataset.scrolling;
        if (landing.current) {
          landing.current = false;
          vp.mountWindow = null;
          syncMount(el);
        }
      }, SCROLLING_MS);

      const live = liveViewportRef.current;
      if (!live.singleSection || !live.layout || vp.restoring) return;
      vp.settledTop = null;
      vp.anchor = captureAnchor(live.layout, live.ids, top, el.clientHeight);
      if (live.anchorStorageKey) {
        takePending();
        vp.pendingSave = {
          key: live.anchorStorageKey,
          anchor: mappedAnchor(vp.anchor),
          timer: window.setTimeout(flushSave, SAVE_ANCHOR_MS),
        };
      }
    },
    [
      viewportRef,
      liveViewportRef,
      prioritizeScrollLanding,
      syncMount,
      checkEdges,
      flushSave,
      mappedAnchor,
      takePending,
    ],
  );

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const vp = viewportRef.current;
    const smooth = smoothWheelEnabled
      ? createSmoothWheel(el, {
          limit: () => Math.max(0, liveViewportRef.current.totalHeight + scrollRoom(el) - el.clientHeight),
        })
      : null;
    vp.smoothWheel = smooth;

    if (!zoomable) {
      return () => {
        smooth?.dispose();
        vp.smoothWheel = null;
      };
    }

    const z = vp.zoom;
    const commit = () => {
      const value = z.value;
      clearTimeout(z.timer);
      z.value = null;
      z.pin = null;
      z.count = createNotchCounter();
      if (value === null) return;
      const { density } = liveViewportRef.current;
      const { onDensityPreview: previewCb, onDensityCommit: commitCb } = callbacksRef.current;
      if (value === density) {
        setPreviewDensity(null);
        previewCb?.(null);
      } else {
        commitCb?.(value);
      }
    };

    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      smooth?.stop();
      const notches = z.count(e);
      if (!notches) return;
      clearTimeout(z.timer);
      z.timer = window.setTimeout(commit, ZOOM_COMMIT_MS);
      const { layout, ids, density, previewDensity } = liveViewportRef.current;
      const from = z.value ?? previewDensity ?? density;
      const next = zoomDensity(from, notches);
      if (next === from || !layout) return;
      z.value = next;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (!z.pin || Math.hypot(z.pin.x - x, z.pin.y - y) > 2) {
        const i = cardAt(layout, x + el.scrollLeft, y + el.scrollTop);
        z.pin = i >= 0 ? { id: ids[i], x, y } : null;
      }
      vp.zoomPin = z.pin ? { id: z.pin.id, pointerY: y } : null;
      prepareReflow();
      flushSync(() => setPreviewDensity(next));
      callbacksRef.current.onDensityPreview?.(next);
    };

    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", wheel);
      smooth?.dispose();
      vp.smoothWheel = null;
      if (z.value !== null) commit();
    };
  }, [scrollerRef, viewportRef, liveViewportRef, smoothWheelEnabled, zoomable, prepareReflow, setPreviewDensity]);

  return { mount, mountAt, syncMount, onScroll, checkEdges, saveMappedAnchor };
}
