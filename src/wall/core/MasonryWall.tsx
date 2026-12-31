// Deep shared masonry wall module: hides geometry, virtualization, scroll anchors, reflow, zoom, and interactions.

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { SCROLL_BAR_HIT, ScrollArea } from "../../ui/ScrollArea";
import { resolveCachedCardNode, type RenderedItemCache } from "./itemNodeCache";
import {
  captureAnchor,
  layoutSections,
  masonryColumns,
  mergeSectionLayouts,
  resolveAnchor,
  visible,
  type Layout,
  type LayoutBreak,
  type SectionLayout,
} from "./layout";
import {
  DEFAULT_CAP_RATIO,
  DEFAULT_GAP,
  DEFAULT_OVERSCAN,
  DEFAULT_PAD,
  DEFAULT_TARGET,
  type MasonryWallProps,
  type WallItem,
  type WallScrollerProps,
  type WallSectionInput,
} from "./types";
import { projectItems } from "./wallPages";
import { createInteractionState, useWallInteractions } from "./useWallInteractions";
import { createReflowState, type LiveGeometry, useWallReflow } from "./useWallReflow";
import { useWallHeader, WALL_CHROME_ATTR } from "./useWallHeader";
import { createViewportState, type LiveViewportSnapshot, useWallViewport } from "./useWallViewport";

const EMPTY_SET: ReadonlySet<string> = new Set();

/** Header box: contains its children's margins, and paints above the canvas pulled up beneath it. */
const HEADER_STYLE = { display: "flow-root", position: "relative", zIndex: 1 } as const;

export function MasonryWall<T extends WallItem>({
  ref,
  items,
  sections,
  cardAdapter,
  density = DEFAULT_TARGET,
  uiScale = 1,
  gap = DEFAULT_GAP,
  pad = DEFAULT_PAD,
  capRatio = DEFAULT_CAP_RATIO,
  lead = null,
  overscan = DEFAULT_OVERSCAN,
  prioritizeScrollLanding = false,
  onDensityPreview,
  onDensityCommit,
  holdReflow = false,
  inset = 0,
  settle = null,
  animateReflow = true,
  smoothWheel = true,
  zoomable = true,
  hasMore = false,
  complete = false,
  anchorStorageKey = null,
  mapStoredAnchor,
  suspended = false,
  nearEndOffset = 1200,
  onNearEnd,
  onTopSectionChange,
  selection,
  tray = null,
  renderBreak,
  onViewportChange,
  onContainerKeyDown,
  className,
  scrollAreaClassName,
  canvasClassName,
  canvasData,
  role,
  ariaLabel,
  ariaMultiselectable,
  empty,
  header,
  canvasAfterItems,
  afterCanvas,
  renderScroller,
}: MasonryWallProps<T>) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const reflowRef = useRef(createReflowState());
  const [viewport] = useState(() => createViewportState(anchorStorageKey));
  const viewportRef = useRef(viewport);
  const interactionRef = useRef(createInteractionState());
  const placedRef = useRef<SectionLayout[] | null>(null);
  const renderedCache = useRef<RenderedItemCache<T>>(new Map());
  const nextCache: RenderedItemCache<T> = new Map();

  const [previewDensity, setPreviewDensity] = useState<number | null>(null);
  const prevDensityRef = useRef(density);
  if (prevDensityRef.current !== density) {
    prevDensityRef.current = density;
    if (previewDensity !== null) setPreviewDensity(null);
  }

  const singleSection = sections === undefined;
  const scaledGap = gap / uiScale;
  const scaledPad = pad / uiScale;
  // 右侧留出滚动区的命中区（CSS 像素，跟着界面缩放），卡片不伸进滑块那一条（design/ui-system/scroll-area.md）。
  const padEnd = Math.max(scaledPad, SCROLL_BAR_HIT);
  const scaledTarget = (previewDensity ?? density) / uiScale;
  const trayAt = tray?.at;
  const trayCount = tray?.count ?? 0;
  const trayPad = (tray?.pad ?? 0) / uiScale;

  const normalizedSections = useMemo<readonly WallSectionInput<T>[]>(() => {
    if (sections !== undefined) {
      if (trayAt === undefined) return sections;
      // A multi-section wall gets its tray as the break of the section holding the host (`tray.at` is a flat index).
      let start = 0;
      return sections.map((section) => {
        const from = start;
        start += section.items.length;
        if (trayAt < from || trayAt >= start) return section;
        return { ...section, break: { kind: "tray", at: trayAt - from, count: trayCount, pad: trayPad } };
      });
    }
    return [
      {
        key: "default",
        items: items ?? [],
        break: trayAt === undefined ? null : { kind: "tray", at: trayAt, count: trayCount, pad: trayPad },
      },
    ];
  }, [sections, items, trayAt, trayCount, trayPad]);

  const flatItems = useMemo(() => {
    if (singleSection) return items ?? [];
    return normalizedSections.flatMap((section) => section.items);
  }, [singleSection, items, normalizedSections]);

  const lastItems = useRef<ReturnType<typeof projectItems> | undefined>(undefined);
  const projected = useMemo(() => projectItems(flatItems, lastItems.current), [flatItems]);
  useLayoutEffect(() => {
    lastItems.current = projected;
  }, [projected]);
  const { ids, position, input } = projected;
  const trayIds = useMemo(() => (tray ? new Set(ids.slice(tray.at, tray.at + tray.count)) : EMPTY_SET), [ids, tray]);

  const liveGeometryRef = useRef<LiveGeometry>({ layout: null, ids, position });
  const liveViewportRef = useRef<LiveViewportSnapshot>({
    layout: null,
    ids,
    sections: [],
    sectionsInput: normalizedSections,
    totalHeight: 0,
    viewportHeight: 0,
    width: 0,
    density,
    previewDensity,
    hasMore,
    nearEndOffset,
    anchorStorageKey,
    singleSection,
  });

  const syncMountProxy = useRef<(el: HTMLElement) => void>(() => {});
  const syncMountStable = useCallback((el: HTMLElement) => syncMountProxy.current(el), []);

  const { size, shifted, prepareReflow, scheduleReflow, holdForDoubleClick, applyAfterLayout } = useWallReflow({
    scrollerRef,
    reflowRef,
    viewportRef,
    liveRef: liveGeometryRef,
    syncMount: syncMountStable,
    holdReflow,
    inset,
    settle,
    animateReflow,
  });

  const {
    mount: currentMount,
    mountAt,
    syncMount,
    onScroll,
    checkEdges,
    saveMappedAnchor,
  } = useWallViewport({
    scrollerRef,
    viewportRef,
    liveViewportRef,
    overscan,
    prioritizeScrollLanding,
    smoothWheelEnabled: smoothWheel,
    zoomable,
    anchorStorageKey,
    mapStoredAnchor,
    onDensityPreview,
    onDensityCommit,
    onNearEnd,
    onTopSectionChange,
    prepareReflow,
    setPreviewDensity,
  });
  syncMountProxy.current = syncMount;
  const { headerRef, headerHeight } = useWallHeader(scrollerRef, syncMount);

  const usesViewportHeight = useMemo(
    () =>
      normalizedSections.some(
        (section) => section.break?.kind === "band" && typeof section.break.height === "function",
      ),
    [normalizedSections],
  );
  const bandViewportHeight = usesViewportHeight ? size.height : 0;
  const inputs = useMemo(() => {
    let offset = 0;
    return normalizedSections.map((section) => {
      let resolvedBreak: LayoutBreak | null = null;
      if (section.break) {
        if (section.break.kind === "band") {
          const rawHeight = section.break.height;
          resolvedBreak = {
            kind: "band",
            at: section.break.at,
            height: typeof rawHeight === "function" ? rawHeight(bandViewportHeight) : rawHeight,
          };
        } else {
          resolvedBreak = section.break;
        }
      }
      const start = offset;
      offset += section.items.length;
      return { key: section.key, items: singleSection ? input : input.slice(start, offset), break: resolvedBreak };
    });
  }, [normalizedSections, bandViewportHeight, singleSection, input]);
  // Density only chooses a column count. Placement and canvas coordinates depend on the resulting columns.
  const columns = masonryColumns({ width: size.width, target: scaledTarget, gap: scaledGap, pad: scaledPad, padEnd });
  const [placedLead, setPlacedLead] = useState<number | null>(null);
  const resolvedSections = useMemo(() => {
    const result = layoutSections(
      inputs,
      { width: size.width, columns, gap: scaledGap, pad: scaledPad, padEnd, capRatio, lead: placedLead },
      placedRef.current,
      headerHeight,
    );
    placedRef.current = result.sections;
    return result;
  }, [inputs, size.width, columns, scaledGap, scaledPad, padEnd, capRatio, placedLead, headerHeight]);

  const placed = resolvedSections.sections;
  const totalHeight = resolvedSections.totalHeight;

  // Every item's box in canvas coordinates, which equal scroll coordinates: the canvas starts at the top of the
  // scroller and the sections start below the header. Selection, arrow keys, anchors and mounting all use it.
  const wallLayout: Layout = useMemo(() => mergeSectionLayouts(placed, totalHeight), [placed, totalHeight]);
  // Even with the same boxes, a wheel step still applies its pointer anchor and synchronizes the viewport.
  const layoutUpdate = useMemo(() => ({ layout: wallLayout, scaledTarget }), [wallLayout, scaledTarget]);

  liveGeometryRef.current = { layout: singleSection ? wallLayout : null, ids, position };
  liveViewportRef.current = {
    layout: singleSection ? wallLayout : null,
    ids,
    sections: placed,
    sectionsInput: normalizedSections,
    totalHeight,
    viewportHeight: size.height,
    width: size.width,
    density,
    previewDensity,
    hasMore,
    nearEndOffset,
    anchorStorageKey,
    singleSection,
  };

  const {
    handlersRef,
    finishTrayUncheck,
    selectAll,
    prepareTrayOpen,
    prepareTrayClose,
    handleBlankClick,
    handleTrayBackgroundClick,
    handleContextMenuCapture,
    handleWallKeyDown,
  } = useWallInteractions({
    scrollerRef,
    interactionRef,
    viewportRef,
    reflowRef,
    ids,
    items: flatItems,
    position,
    layout: wallLayout,
    tray,
    trayIds,
    selection,
    suspended,
    margin: scaledGap,
    syncMount,
    prepareReflow,
    holdForDoubleClick,
    onContainerKeyDown,
  });

  useLayoutEffect(() => {
    applyAfterLayout({
      layout: layoutUpdate.layout,
      ids,
      itemCount: flatItems.length,
      hasMore,
      anchorStorageKey: singleSection ? anchorStorageKey : null,
      // Multi-section walls do not track the anchor while scrolling: a tray anchor applies once.
      keepAnchor: singleSection,
      saveMappedAnchor,
      onPostSync: (el) => {
        if (!singleSection) checkEdges(el.scrollTop, el.clientHeight);
      },
    });
  }, [
    applyAfterLayout,
    layoutUpdate,
    ids,
    flatItems.length,
    hasMore,
    anchorStorageKey,
    singleSection,
    saveMappedAnchor,
    checkEdges,
  ]);

  useLayoutEffect(() => {
    // Restoring the tray anchor can schedule a second commit to mount the new viewport.
    if (currentMount === viewportRef.current.mountWindow) finishTrayUncheck();
  });

  // Measure the items where they are before the cell opens or closes, so the reflow can move them from there.
  const placeLead = useEffectEvent(() => {
    const atTop = (scrollerRef.current?.scrollTop ?? 0) < scaledPad;
    const next = lead && singleSection && atTop ? lead : null;
    if (next === placedLead) return;
    // Measured and laid out in one commit, so the items can still slide while the sidebar opens beside them.
    prepareReflow(false, false, true);
    setPlacedLead(next);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies(lead): only a change of `lead` opens or closes the cell; scrolling in between does not
  useLayoutEffect(() => placeLead(), [lead]);

  useEffect(() => {
    if (singleSection && !onNearEnd && !onTopSectionChange) return;
    const el = scrollerRef.current;
    // Pass normalizedSections/totalHeight via live snapshot sync check so edge trigger stays aligned on input/height updates.
    if (normalizedSections && totalHeight >= 0) {
      checkEdges(el ? el.scrollTop : viewportRef.current.scrollTop, el ? el.clientHeight : size.height);
    }
  }, [singleSection, onNearEnd, onTopSectionChange, checkEdges, normalizedSections, totalHeight, size.height]);

  // 换列后同一张图可能已隔了几屏。按将要恢复的阅读位置挂载，避免先把它卸下再装回来。
  const anchorTop =
    shifted && singleSection && animateReflow ? resolveAnchor(wallLayout, ids, viewportRef.current.anchor) : null;
  const mount = anchorTop === null ? currentMount : mountAt(anchorTop, size.height);
  const lastOpenedId = interactionRef.current.lastOpened;
  const mountedSingle = useMemo(() => {
    if (!singleSection) return null;
    const found = new Set(visible(layoutUpdate.layout, mount.top, mount.bottom));
    const reflow = reflowRef.current;
    for (const id of [lastOpenedId, ...reflow.beforeReflow.keys(), ...reflow.motions.keys()]) {
      const i = id === null || reflow.trayMotion?.flights.has(id) ? undefined : position.get(id);
      if (i !== undefined) found.add(i);
    }
    return [...found].sort((a, b) => a - b);
  }, [singleSection, layoutUpdate, mount, position, lastOpenedId]);

  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  useEffect(() => {
    onViewportChangeRef.current?.({
      layout: layoutUpdate.layout,
      mount,
      scrollDirection: viewportRef.current.scrollDirection,
      viewportHeight: size.height,
      width: size.width,
    });
  }, [layoutUpdate, mount, size.height, size.width]);

  useLayoutEffect(() => {
    renderedCache.current = nextCache;
  });

  const scrollToSection = useCallback(
    (key: string) => {
      const s = placed.find((entry) => entry.key === key);
      if (s && scrollerRef.current) scrollerRef.current.scrollTo?.({ top: s.top, behavior: "smooth" });
    },
    [placed],
  );

  useImperativeHandle(
    ref,
    () => ({
      scroller: () => scrollerRef.current,
      layout: () => liveGeometryRef.current.layout,
      layoutSnapshot: () => ({
        boxes: new Map(liveGeometryRef.current.layout ? ids.map((id, i) => [id, wallLayout.boxes[i]]) : []),
        scrollTop: scrollerRef.current?.scrollTop ?? 0,
      }),
      prepareReflow,
      scheduleReflow,
      beginRestore: () => {
        viewportRef.current.restoring = true;
      },
      restoring: () => viewportRef.current.restoring,
      getAnchor: () => viewportRef.current.anchor,
      setAnchor: (next) => {
        viewportRef.current.anchor = next;
      },
      visibleItemId: () => {
        const el = scrollerRef.current;
        const cur = liveGeometryRef.current.layout;
        if (!el || !cur) return null;
        return captureAnchor(cur, liveGeometryRef.current.ids, el.scrollTop, el.clientHeight)?.id ?? null;
      },
      previewDensity: (value) => {
        prepareReflow();
        setPreviewDensity(value);
      },
      selectAll,
      scrollToSection,
      prepareTrayOpen,
      prepareTrayClose,
    }),
    [ids, wallLayout, prepareReflow, scheduleReflow, selectAll, scrollToSection, prepareTrayOpen, prepareTrayClose],
  );

  const setScrollerNode = useCallback((node: HTMLDivElement | null) => {
    scrollerRef.current = node;
  }, []);
  const stopSmoothWheel = useCallback(() => viewportRef.current.smoothWheel?.stop(), []);

  const selectedSet = selection?.selected ?? EMPTY_SET;
  const interactive = !!selection;
  const breakBox = tray && wallLayout.breakKind === "tray" ? wallLayout.breakBox : null;

  const setSize = role === "listbox" ? (complete ? flatItems.length : -1) : undefined;
  const renderedItems: ReactNode[] = [];
  if (singleSection && mountedSingle) {
    const itemsList = flatItems;
    for (const i of mountedSingle) {
      const item = itemsList[i];
      if (!item) continue;
      const box = wallLayout.boxes[i];
      const trayIndex = tray && i >= tray.at && i < tray.at + tray.count ? i - tray.at + 1 : 0;
      renderedItems.push(
        resolveCachedCardNode({
          item,
          index: i,
          setSize,
          box,
          selected: selectedSet.has(item.id),
          trayIndex,
          adapter: cardAdapter,
          prevCache: renderedCache.current,
          nextCache,
          handlersRef,
          interactive,
        }),
      );
    }
  } else {
    let sectionOffset = 0;
    for (let sIdx = 0; sIdx < placed.length; sIdx++) {
      const secLayout = placed[sIdx];
      const secItems = normalizedSections[sIdx]?.items ?? [];
      const visibleIndices = visible(secLayout.layout, mount.top - secLayout.top, mount.bottom - secLayout.top);
      for (const i of visibleIndices) {
        const item = secItems[i];
        if (!item) continue;
        const rawBox = secLayout.layout.boxes[i];
        const box = secLayout.top === 0 ? rawBox : { ...rawBox, y: secLayout.top + rawBox.y };
        const flat = sectionOffset + i;
        const trayIndex = tray && flat >= tray.at && flat < tray.at + tray.count ? flat - tray.at + 1 : 0;
        renderedItems.push(
          resolveCachedCardNode({
            item,
            index: flat,
            setSize,
            box,
            selected: selectedSet.has(item.id),
            trayIndex,
            adapter: cardAdapter,
            prevCache: renderedCache.current,
            nextCache,
            handlersRef,
            interactive,
          }),
        );
      }
      sectionOffset += secItems.length;
    }
  }

  const content = (
    <>
      {header !== undefined && header !== null && header !== false && (
        <div ref={headerRef} {...{ [WALL_CHROME_ATTR]: "" }} style={HEADER_STYLE}>
          {header}
        </div>
      )}
      {empty !== undefined && empty !== null && empty !== false ? (
        empty
      ) : (
        // The canvas is the item list: the header stays outside it. It is pulled up under the header so its
        // coordinates equal the scroller's; the header paints above it.
        <div
          {...canvasData}
          className={canvasClassName}
          role={role}
          aria-label={ariaLabel}
          aria-multiselectable={ariaMultiselectable}
          style={{ height: totalHeight, marginTop: headerHeight ? -headerHeight : undefined }}
        >
          {tray && breakBox && (
            <div
              className={tray.className}
              data-wall-tray=""
              onClick={handleTrayBackgroundClick}
              style={{
                left: `${breakBox.x}px`,
                top: `${breakBox.y}px`,
                width: `${breakBox.w}px`,
                height: `${breakBox.h}px`,
              }}
            />
          )}
          {renderedItems}
          {renderBreak && placed.map((sec) => renderBreak(sec))}
          {canvasAfterItems}
        </div>
      )}
      {afterCanvas}
    </>
  );

  const scrollerProps: WallScrollerProps = {
    ref: setScrollerNode,
    className,
    "data-wall-scroller": "",
    tabIndex: selection ? -1 : undefined,
    inert: !!suspended || undefined,
    onScroll,
    onKeyDown: handleWallKeyDown,
    onClick: selection ? handleBlankClick : undefined,
    onContextMenuCapture: selection?.hasContextMenu ? handleContextMenuCapture : undefined,
  };

  // 细滑块（src/ui/ScrollArea.tsx）：拖动与点轨道之前先停下平滑滚轮，不和它抢 scrollTop。
  return (
    <ScrollArea className={scrollAreaClassName} onBeforeScroll={stopSmoothWheel}>
      {renderScroller ? renderScroller(scrollerProps, content) : <div {...scrollerProps}>{content}</div>}
    </ScrollArea>
  );
}
