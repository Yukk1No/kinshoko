import { isTrashScope } from "../library/trashScope";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderOpen, Image, Search, Trash } from "kubai-icons-react/line";
import { EmptyState } from "../ui/EmptyState";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import { MenuPopup } from "../ui/Menu";
import { useUiScale } from "../shell/uiScale";
import { useDevicePixelRatio } from "../ui/devicePixelRatio";
import { MasonryWall, type MasonryWallHandle, type WallCardAdapter } from "./core";
import { ensureDoubleClickLoader } from "./doubleClick";
import type { WallMenuTarget } from "./WallMenu";
import {
  CAP_RATIO,
  GAP,
  NO_CONDITIONS,
  OVERSCAN,
  PAD,
  TARGET,
  type BrowserCard,
  type BrowsePager,
  type WallProps,
  createLocalBrowsePager,
  wallAnchorKey,
  imageDragMode,
} from "./wallShared";
import { wallCardNode, type CardHandlers } from "./WallCard";
import { cardInset, expandTray, TRAY_PAD, useOpenTray, veiledSheets, stackHolding, storableAnchor } from "./imageSets";
import { cardRenderKey, sameBrowserCard, type WallCardItem } from "./mountedCardNode";
import { useTrayGhosts } from "./useTrayGhosts";
import { useWallHandle } from "./useWallHandle";
import { useWallPages } from "./useWallPages";
import { useReleaseLanding, useSealRelease } from "./useSealRelease";
import { usePrefetchThumbnails } from "./usePrefetchThumbnails";
import { thumbnailTier } from "./thumbnailTier";
import { useWallCaptureSources } from "./useWallCaptureSources";
import { errorText } from "../ipc";
import { dragFrozen } from "../workspace/frozenConsumers";
import { useWallSelectAll } from "./useWallSelectAll";
import {
  buildLibraryDragPayload,
  handleLibraryCardKey,
  handleLibraryWallKey,
  usePasteShortcut,
} from "./wallInteractions";

export { DRAG_IMAGE_SOURCES, DRAG_IMAGES, scopeKey } from "./wallShared";
export type { BrowserCard, CardCommand, WallHandle } from "./wallShared";

ensureDoubleClickLoader();

/**
 * 资料库图片墙 Adapter：面向通用 `MasonryWall` 深模块注入资料库参考图流、图集叠放与托盘、
 * 安全模式封印/释放、右键菜单、拖出载荷及缩略图预取。
 */
export function Wall({
  hidden = false,
  workspaceScope,
  onInspectSources,
  onCardsChange,
  browsePager,
  density = TARGET,
  onDensityPreview,
  onDensityCommit,
  onTotalChange,
  onError,
  scope,
  conditions = NO_CONDITIONS,
  reloadKey,
  safeMode = true,
  holdReflow = false,
  inset = 0,
  settle = null,
  selected,
  onSelectionChange,
  onSelectAllStart,
  frozenSelection,
  onOpenImage,
  viewerOpen: viewer,
  menu,
  onCardCommand,
  onPaste,
  emptyAction,
  emptyOverride,
  stackSets = false,
  ref,
  reveal = null,
  onRevealed,
  onRemoving,
  onPutBack,
}: WallProps & { hidden?: boolean }) {
  const viewerOpen = !!viewer;
  const searching = conditions.conditions.length > 0;
  const storeKey = searching ? null : wallAnchorKey(workspaceScope);
  const coreRef = useRef<MasonryWallHandle>(null);

  const [cards, setCards] = useState<BrowserCard[]>([]);
  const shownCards = useRef(cards);
  shownCards.current = cards;
  const { openSet, setOpenSet, shown, tray, trayIds } = useOpenTray(cards, stackSets);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  const publishCards = useRef<(next: BrowserCard[]) => void>(() => {});
  publishCards.current = (next) => {
    onCardsChange?.(expandTray(next, stackSets ? openSet : null).shown);
  };
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stacked, setStacked] = useState(0);
  useEffect(() => {
    onTotalChange?.(total === null ? null : total + stacked);
  }, [onTotalChange, total, stacked]);

  const localPager = useRef<BrowsePager | null>(null);
  if (!localPager.current) localPager.current = createLocalBrowsePager();
  const pager = browsePager ?? localPager.current;
  const inflight = useRef<number | null>(null);
  const view = useRef({ conditions, workspaceScope, safeMode });
  view.current = { conditions, workspaceScope, safeMode };
  const lens = `${JSON.stringify(conditions)}\n${safeMode}\n${JSON.stringify(workspaceScope)}`;
  const prevLens = useRef(lens);
  useLayoutEffect(() => {
    if (prevLens.current === lens) return;
    prevLens.current = lens;
    pager.invalidate();
    inflight.current = null;
    setCursor(null);
  }, [lens, pager]);
  useLayoutEffect(() => {
    return () => {
      pager.invalidate();
      inflight.current = null;
    };
  }, [pager]);

  const pendingRemoval = useRef(new Set<string>());
  const releasePage = useRef(false);
  const sealDrop = useRef(0);
  useEffect(() => () => cancelAnimationFrame(sealDrop.current), []);

  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const selection = useWallSelectAll({
    total: total === null ? null : total + stacked,
    query: { scope: workspaceScope, conditions, cursor, stackSets },
    safeMode,
    pager,
    selected,
    cards,
    shown,
    openSet,
    viewerOpen,
    onSelectionChange,
    onSelectAllStart,
    frozenSelection,
    onError: onError ?? ((error) => setError(errorText(error))),
  });
  const loadMoreRef = useRef<() => void>(() => {});
  const lastOpened = useRef<string | null>(null);
  const removing = useRef(onRemoving);
  removing.current = onRemoving;
  const puttingBack = useRef(onPutBack);
  puttingBack.current = onPutBack;
  const order = useCallback(() => shownRef.current.map((card) => card.id), []);

  const { succeeding } = useWallHandle({
    ref,
    coreRef,
    pager,
    inflight,
    loadMoreRef,
    canActOnSelection: selection.canActOnSelection,
    shownCards,
    pendingRemoval,
    setCards,
    setTotal,
    setStacked,
    order,
    onRemoving: removing,
    onPutBack: puttingBack,
  });

  const uiScale = useUiScale();
  const dpr = useDevicePixelRatio();
  const {
    t,
    i18n: { language },
  } = useTranslation("wall");
  const thumbnailPx = useMemo(() => Math.ceil((density / uiScale) * 1.5 * dpr), [density, uiScale, dpr]);
  const tier = thumbnailTier(thumbnailPx);

  useEffect(() => {
    onCardsChange?.(shown);
  }, [shown, onCardsChange]);

  // 跳到某张图（#519）：它收在一摞里时打开那一摞并停在这一页上，选中的才看得见。
  const sought = useRef(false);
  useLayoutEffect(() => {
    if (!reveal) {
      // 定位没到就作废了：墙里为那张图追页的锚点一起撤掉。
      if (sought.current) coreRef.current?.setAnchor(null);
      sought.current = false;
      return;
    }
    sought.current = true;
    // 查找结果不记滚动位置：要定位的图直接交给墙当锚点，首次读取才会读到它为止。
    if (storeKey !== null || shownCards.current.length) return;
    coreRef.current?.beginRestore();
    coreRef.current?.setAnchor({ id: reveal, delta: -12 });
  }, [reveal, storeKey]);
  const arrivedAt = useRef(onRevealed);
  arrivedAt.current = onRevealed;
  useEffect(() => {
    if (!reveal) return;
    const holder = cards.find((card) => card.id === reveal || card.set?.pages.some((page) => page.id === reveal));
    if (!holder) {
      // 记住了这张图的位置时，第一批结果会一直读到它为止：结果到了还没有，就是这个范围里没有它。
      // 读取失败和读完没有这张图分开说。
      if (error !== null) arrivedAt.current?.(null);
      else if (total !== null) arrivedAt.current?.(false);
      return;
    }
    if (holder.set && !trayIds.has(reveal)) {
      coreRef.current?.beginRestore();
      coreRef.current?.setAnchor({ id: reveal, delta: -12 });
      setOpenSet(holder.set.key);
      return;
    }
    sought.current = false;
    arrivedAt.current?.(true);
  }, [reveal, cards, total, error, trayIds, setOpenSet]);

  const getScroller = useCallback(() => coreRef.current?.scroller() ?? null, []);
  useWallCaptureSources({ viewerOpen, getScroller, cards: shown });

  const { loadMore } = useWallPages({
    coreRef,
    columnWidth: density / uiScale,
    setCards,
    cursor,
    setCursor,
    setTotal,
    setError,
    pager,
    inflight,
    view,
    shownCards,
    publishCards,
    preservedIds: selectedRef,
    syncSelection: selection.page,
    releasePage,
    reloadKey,
    loadMoreRef,
    workspaceScope,
    safeMode,
    pendingRemoval,
    stackSets,
    setStacked,
  });

  const { revealed, arriving, fxHost, fx, releaseDue, book, releaseOnScreen } = useSealRelease({
    safeMode,
    cards,
    setCards,
    coreRef,
    shownCards,
    sealDrop,
    viewerOpen,
    releasePage,
  });

  const { onViewportChange: handleViewportChange, limitWhile } = usePrefetchThumbnails({ cards: shown, thumbnailPx });

  const viewport = selection.viewport;
  const onViewportChange = useCallback(
    (info: Parameters<typeof viewport>[0]) => {
      handleViewportChange(info);
      viewport(info);
    },
    [handleViewportChange, viewport],
  );

  useReleaseLanding({
    releaseDue,
    safeMode,
    cards: shown,
    coreRef,
    releasePage,
    fx,
    book,
    viewerOpen,
    releaseOnScreen,
  });

  const [menuCapture, setMenuCapture] = useState<{
    target: WallMenuTarget;
    selected?: ReadonlySet<string>;
    pending?: ReturnType<typeof selection.pendingSelectAll>;
  } | null>(null);
  if (menuCapture?.selected && menuCapture.selected !== selected) {
    const { pending, target } = menuCapture;
    setMenuCapture(
      pending?.picked === selected && target.kind === "cards" && selected.has(target.cards[0].id)
        ? {
            target: {
              ...target,
              count: selection.frozen.snapshot()?.summary.count,
              cards: selection.actionCards(target.cards),
            },
            selected,
          }
        : null,
    );
  }
  const activeMenuTarget = menuCapture?.target;
  const { openTray, closeTray } = useTrayGhosts({
    coreRef,
    shown,
    tray,
    openSet,
    setOpenSet,
    thumbnailPx,
    veiled: (card) => card.adult && (safeMode || !revealed.has(card.id)),
    safeMode,
  });

  const pruneClosedTray = useCallback(() => {
    if (!trayIds.size || !tray || selection.preserveTraySelection) return;
    const hostId = shownRef.current[tray.at]?.id;
    const next = new Set([...selectedRef.current].filter((id) => !trayIds.has(id) || id === hostId));
    if (next.size !== selectedRef.current.size) selection.select(next);
  }, [trayIds, tray, selection.preserveTraySelection, selection.select]);

  const switchTray = useCallback(
    (card: BrowserCard) => {
      pruneClosedTray();
      openTray(card);
    },
    [pruneClosedTray, openTray],
  );

  const openCard = useCallback(
    (card: BrowserCard) => {
      if (card.set && !trayIds.has(card.id)) {
        switchTray(card);
        return;
      }
      lastOpened.current = card.id;
      onOpenImage(card);
    },
    [trayIds, switchTray, onOpenImage],
  );

  const cardHandlers = useRef<CardHandlers>(null!);
  cardHandlers.current = {
    click: () => {},
    open: openCard,
    cardKey: () => {},
    dragStart: () => {},
    inspect:
      onInspectSources &&
      ((card) => {
        if (trayIds.size && !trayIds.has(card.id)) {
          pruneClosedTray();
          closeTray(card.id);
        }
        onInspectSources(card);
      }),
    openTray: (card) => {
      if (card.set) switchTray(card);
    },
    check: () => {},
  };

  usePasteShortcut({ onPaste, viewerOpen, getScroller });

  const wallItems = useMemo<WallCardItem[]>(
    () =>
      shown.map((card) => ({
        id: card.id,
        width: card.width,
        height: card.height,
        inset: card.set ? (columnWidth: number) => cardInset(card, columnWidth, uiScale) : undefined,
        card,
      })),
    [shown, uiScale],
  );

  const dragMode = imageDragMode(workspaceScope);
  const cardAdapter: WallCardAdapter<WallCardItem> = {
    sameItem: (a, b) => sameBrowserCard(a.card, b.card),
    renderKey: ({ card }) =>
      cardRenderKey({
        uiScale,
        veiled: card.adult && (safeMode || !revealed.has(card.id)),
        leaving: card.adult && safeMode,
        landing: arriving.has(card.id),
        tier,
        language,
        veiledPages: veiledSheets(card, safeMode, revealed),
        dragMode,
      }),
    renderCard: ({ item, box, trayIndex, itemProps, toggleSelect }) => {
      const card = item.card;
      const veiled = card.adult && (safeMode || !revealed.has(card.id));
      return wallCardNode({
        card,
        thumbnailPx,
        b: box,
        landing: arriving.has(card.id),
        veiled,
        leaving: card.adult && safeMode,
        selected,
        dragMode,
        cardHandlers,
        lastOpened,
        trayPage: trayIndex,
        uiScale,
        veiledPages: veiledSheets(card, safeMode, revealed),
        itemProps,
        toggleSelect,
      });
    },
  };

  // 智能文件夹本身就是一组条件：空着时与查找没有结果说同一句，不说图库是空的。
  const matching = searching || workspaceScope.kind === "smartFolder";
  const emptyNode =
    total === 0
      ? (emptyOverride ?? (
          <EmptyState
            size="page"
            title={matching ? t("empty.searching") : t(`empty.${scope.kind}`)}
            icon={
              matching ? (
                <Search size={24} strokeWidth={1.75} trigger="none" />
              ) : isTrashScope(scope) ? (
                <Trash size={24} strokeWidth={1.75} trigger="none" />
              ) : scope.kind === "folder" || scope.kind === "folderTree" ? (
                <FolderOpen size={24} strokeWidth={1.75} trigger="none" />
              ) : (
                <Image size={24} strokeWidth={1.75} trigger="none" />
              )
            }
            actions={emptyAction?.(searching)}
          />
        ))
      : undefined;

  return (
    <ContextMenu.Root
      open={menuCapture !== null}
      disabled={!menu}
      onOpenChange={(next) => {
        if (!next) setMenuCapture(null);
      }}
    >
      <MasonryWall
        ref={coreRef}
        items={wallItems}
        cardAdapter={cardAdapter}
        density={density}
        uiScale={uiScale}
        gap={GAP}
        pad={PAD}
        capRatio={CAP_RATIO}
        overscan={OVERSCAN}
        prioritizeScrollLanding
        onDensityPreview={onDensityPreview}
        onDensityCommit={onDensityCommit}
        holdReflow={holdReflow}
        inset={inset}
        settle={settle}
        hasMore={cursor !== null}
        nearEndOffset={OVERSCAN * 2}
        onNearEnd={cursor ? () => void loadMore() : undefined}
        anchorStorageKey={storeKey}
        mapStoredAnchor={(anchor) => storableAnchor(anchor, shownRef.current, tray, trayIds)}
        suspended={viewer}
        onViewportChange={onViewportChange}
        tray={
          tray
            ? {
                hostId: shown[tray.at].id,
                at: tray.at,
                count: tray.count,
                pad: TRAY_PAD,
                className: "wall-tray",
                onClose: () => closeTray(),
                closeOutsideSelector: ".topbar",
              }
            : null
        }
        selection={{
          selected,
          onSelectionChange: selection.select,
          onSpan: selection.span,
          preserveTraySelection: selection.preserveTraySelection,
          onSelectAll: () => selection.selectAll(limitWhile),
          canActOnSelection: selection.canActOnSelection,
          onActivate: (item) => openCard(item.card),
          resolveReturnTarget: (lastId) => stackHolding(shownRef.current, lastId) ?? succeeding(lastId),
          hasContextMenu: !!menu,
          onContextTarget: (target) => {
            if (target.kind === "blank") {
              setMenuCapture({ target });
              return;
            }
            const cards = target.items.map((item) => item.card);
            const fromSelection = selected.has(cards[0].id);
            setMenuCapture({
              target: {
                kind: "cards",
                cards: selection.actionCards(cards),
                count: fromSelection ? selection.frozen.snapshot()?.summary.count : undefined,
                point: target.point,
              },
              selected: fromSelection ? selected : undefined,
              pending: fromSelection ? selection.pendingSelectAll() : null,
            });
          },
          onDragItems:
            dragMode === "disabled"
              ? undefined
              : (dragged, e) =>
                  frozenSelection?.snapshot()?.members.has(dragged[0]?.id)
                    ? dragFrozen(e, frozenSelection)
                    : buildLibraryDragPayload(
                        selection.actionCards(dragged.map((item) => item.card)),
                        workspaceScope,
                        e,
                      ),
          onItemKeyDown: (item, e, resolve) =>
            handleLibraryCardKey(item.card, e, (id) => selection.actionCards(resolve(id).map((x) => x.card)), {
              scope,
              canActOnSelection: selection.canActOnSelection,
              onCardCommand,
            }),
          onWallKeyDown: (e, resolve) =>
            handleLibraryWallKey(
              e,
              (id) => selection.actionCards(resolve(id).map((x) => x.card)),
              selection.selectedCards,
              onCardCommand,
              selection.canActOnSelection,
            ),
        }}
        className="wall"
        scrollAreaClassName="wall-area"
        canvasClassName="wall-canvas"
        role="listbox"
        ariaLabel={t("label")}
        ariaMultiselectable
        header={error ? <p role="alert">{error}</p> : undefined}
        empty={emptyNode}
        canvasAfterItems={<div className="wall-ghosts" aria-hidden="true" />}
        afterCanvas={
          hidden ? null : createPortal(<div className="fx-layer" ref={fxHost} aria-hidden="true" />, document.body)
        }
        renderScroller={(scrollerProps, children) => (
          <ContextMenu.Trigger render={<div {...scrollerProps} data-total={total ?? undefined} />}>
            {children}
          </ContextMenu.Trigger>
        )}
      />
      {menu && activeMenuTarget && (
        <MenuPopup
          label={
            activeMenuTarget.kind === "blank"
              ? t("menu.blankLabel")
              : (activeMenuTarget.count ?? activeMenuTarget.cards.length) > 1
                ? t("menu.cardsLabel", { count: activeMenuTarget.count ?? activeMenuTarget.cards.length })
                : t("menu.cardLabel")
          }
          width={232}
        >
          {menu(activeMenuTarget)}
        </MenuPopup>
      )}
    </ContextMenu.Root>
  );
}
