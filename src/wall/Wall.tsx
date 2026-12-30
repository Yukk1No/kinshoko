import { isTrashScope } from "../library/trashScope";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderOpen, Image, Search, Trash } from "kubai-icons-react/line";
import { EmptyState } from "../ui/EmptyState";
import { RetryNotice } from "../ui/RetryNotice";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import { MenuPopup } from "../ui/Menu";
import { useUiScale } from "../shell/uiScale";
import { useDevicePixelRatio } from "../ui/devicePixelRatio";
import { mapPage } from "./core/wallPages";
import { MasonryWall, type MasonryWallHandle } from "./core";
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
import type { CardHandlers } from "./WallCard";
import { cardInset, TRAY_PAD, stackHolding, storableAnchor } from "./imageSets";
import { createWallCardAdapter, type WallCardItem } from "./wallCardAdapter";
import { useTrayGhosts } from "./useTrayGhosts";
import { useWallHandle } from "./useWallHandle";
import { colorQueryOf, useWallPages } from "./useWallPages";
import { WallReadNotice } from "./WallReadNotice";
import { useWallResults } from "./wallResults";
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

// A search remounts the wall while an interrupted folder jump restores the previous location.
// The workspace pager survives that remount. Protect the first return to the restored location.
const pendingJump = new WeakMap<BrowsePager, string>();

/**
 * 资料库图片墙 Adapter：面向通用 `MasonryWall` 深模块注入资料库参考图流、图集叠放与托盘、
 * 安全模式封印/释放、右键菜单、拖出载荷及缩略图预取。
 */
export function Wall({
  hidden = false,
  covered = false,
  workspaceScope,
  onInspectSources,
  results,
  browsePager,
  density = TARGET,
  onDensityPreview,
  onDensityCommit,
  onError,
  scope,
  conditions = NO_CONDITIONS,
  colors,
  paletteVersion = null,
  reloadKey,
  safeMode = true,
  holdReflow = false,
  inset = 0,
  lead = null,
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
}: WallProps & { hidden?: boolean; covered?: boolean }) {
  const viewerOpen = !!viewer;
  const searching = conditions.conditions.length > 0 || colors !== undefined;
  const storeKey = searching ? null : wallAnchorKey(workspaceScope);
  const coreRef = useRef<MasonryWallHandle>(null);

  const ownResults = useWallResults("");
  const { cards, cursor, total, error, openSet, shown, tray, trayIds, count, store } = results ?? ownResults;
  const setOpenSet = useCallback((key: string | null) => store.update(() => ({ openSet: key })), [store]);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  const localPager = useRef<BrowsePager | null>(null);
  if (!localPager.current) localPager.current = createLocalBrowsePager();
  const pager = browsePager ?? localPager.current;
  // Search and safe mode can hide a valid target. Explicit jumps own their temporary storage and rollback.
  const [rollbackKey] = useState(() => pendingJump.get(pager));
  const cleanupKey = safeMode || hidden || reveal || rollbackKey === storeKey ? null : storeKey;
  const colorQuery = colorQueryOf(colors, paletteVersion);
  const view = useRef({ conditions, colorQuery, workspaceScope, safeMode, cleanupKey });
  view.current = { conditions, colorQuery, workspaceScope, safeMode, cleanupKey };
  const lens = `${JSON.stringify(conditions)}\n${JSON.stringify(colors)}\n${safeMode}\n${JSON.stringify(workspaceScope)}`;
  const prevLens = useRef(lens);
  useLayoutEffect(() => {
    if (prevLens.current === lens) return;
    prevLens.current = lens;
    pager.invalidate();
    store.update(() => ({ cursor: null }));
  }, [lens, pager, store]);
  useLayoutEffect(() => () => pager.invalidate(), [pager]);

  const pendingRemoval = useRef(new Set<string>());
  const releasePage = useRef(false);
  const sealDrop = useRef(0);
  useEffect(() => () => cancelAnimationFrame(sealDrop.current), []);

  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const selection = useWallSelectAll({
    total: count,
    query: { scope: workspaceScope, conditions, cursor, stackSets, ...colorQuery },
    safeMode,
    pager,
    selected,
    cards,
    shown,
    openSet,
    trayIds,
    viewerOpen,
    onSelectionChange,
    onSelectAllStart,
    frozenSelection,
    onError: onError ?? ((error) => store.update(() => ({ error: errorText(error) }))),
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
    loadMoreRef,
    canActOnSelection: selection.canActOnSelection,
    store,
    pendingRemoval,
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

  // 跳到某张图（#519）：它收在一摞里时打开那一摞并停在这一页上，选中的才看得见。
  const sought = useRef(false);
  useLayoutEffect(() => {
    if (!reveal) {
      if (storeKey && !sought.current) pendingJump.delete(pager);
      // 定位没到就作废了：墙里为那张图追页的锚点一起撤掉。
      if (sought.current) coreRef.current?.setAnchor(null);
      sought.current = false;
      return;
    }
    sought.current = true;
    // 查找结果不记滚动位置：要定位的图直接交给墙当锚点，首次读取才会读到它为止。
    if (storeKey !== null) {
      pendingJump.set(pager, storeKey);
      return;
    }
    if (store.now().cards.length) return;
    coreRef.current?.beginRestore();
    coreRef.current?.setAnchor({ id: reveal, delta: -12 });
  }, [reveal, storeKey, store, pager]);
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
    // 读页、找锚点和展开图集照常做，等真墙能接焦点才通知跳转完成。
    if (covered) return;
    sought.current = false;
    arrivedAt.current?.(true);
  }, [reveal, cards, total, error, trayIds, setOpenSet, covered]);

  const getScroller = useCallback(() => coreRef.current?.scroller() ?? null, []);
  useWallCaptureSources({ viewerOpen, getScroller, cards: shown });

  const { loadMore, failure, retry, retrying } = useWallPages({
    coreRef,
    columnWidth: density / uiScale,
    store,
    cursor,
    pager,
    view,
    preservedIds: selectedRef,
    syncSelection: selection.page,
    releasePage,
    reloadKey,
    loadMoreRef,
    workspaceScope,
    safeMode,
    pendingRemoval,
    stackSets,
  });

  const { revealed, arriving, fxHost, fx, releaseDue, book, releaseOnScreen } = useSealRelease({
    safeMode,
    cards,
    store,
    coreRef,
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

  const pruneClosedTray = selection.onTrayCloseSelection;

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
  };

  // Ctrl+V 导入属于整页，不操作底下的图。遮挡期间查外框是否仍在活动页，跳过真墙自己的 inert。
  usePasteShortcut({
    onPaste,
    viewerOpen,
    getScroller: covered ? () => getScroller()?.closest<HTMLDivElement>(".wall-area") ?? null : getScroller,
  });

  const projectCard = useCallback(
    (card: BrowserCard): WallCardItem => ({
      id: card.id,
      width: card.width,
      height: card.height,
      inset: card.set ? (columnWidth: number) => cardInset(card, columnWidth, uiScale) : undefined,
      card,
    }),
    [uiScale],
  );
  const previousPage = useRef<ReturnType<typeof mapPage<BrowserCard, WallCardItem>> | undefined>(undefined);
  const mapped = useMemo(() => mapPage(shown, projectCard, previousPage.current), [shown, projectCard]);
  useLayoutEffect(() => {
    previousPage.current = mapped;
  }, [mapped]);
  const wallItems = mapped.items;

  const dragMode = imageDragMode(workspaceScope);
  const cardAdapter = createWallCardAdapter({
    uiScale,
    safeMode,
    revealed,
    arriving,
    tier,
    language,
    thumbnailPx,
    dragMode,
    cardHandlers,
    lastOpened,
  });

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

  // 一次也没读到：墙里只剩这一件事，用整块；读到过（哪怕是空的）就留着原样，在右下角提示。
  const unread = error !== null && total === null && cards.length === 0;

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
        lead={lead}
        settle={settle}
        hasMore={cursor !== null}
        complete={cursor === null && total === cards.length}
        nearEndOffset={OVERSCAN * 2}
        onNearEnd={cursor ? () => void loadMore() : undefined}
        anchorStorageKey={storeKey}
        mapStoredAnchor={(anchor) => storableAnchor(anchor, shownRef.current, tray, trayIds)}
        suspended={viewer || (covered && "external")}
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
          selectedCount: selection.frozen.snapshot()?.summary.count,
          onSelectionChange: selection.select,
          onSpan: selection.span,
          onTrayCloseSelection: pruneClosedTray,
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
        // 选了几张时每张都给勾（只改画布上的一个属性，不重画卡片），与订阅墙同一条线。
        canvasData={{ "data-multi": selected.size > 1 ? "" : undefined }}
        role="listbox"
        ariaLabel={t("label")}
        ariaMultiselectable
        empty={
          unread ? (
            <RetryNotice variant="block" reason={error} label={t("retry")} busy={retrying} onRetry={retry} />
          ) : (
            emptyNode
          )
        }
        canvasAfterItems={<div className="wall-ghosts" aria-hidden="true" />}
        afterCanvas={
          hidden ? null : createPortal(<div className="fx-layer" ref={fxHost} aria-hidden="true" />, document.body)
        }
        renderScroller={(scrollerProps, children) => (
          <ContextMenu.Trigger
            render={
              <div
                {...scrollerProps}
                style={{ ...scrollerProps.style, ["--wall-card-gap" as string]: `${GAP / uiScale}px` }}
                data-total={total ?? undefined}
                onKeyDownCapture={covered ? (e) => e.stopPropagation() : undefined}
              />
            }
          >
            {children}
          </ContextMenu.Trigger>
        )}
      />
      {failure && !unread && !retrying && <WallReadNotice failure={failure} hidden={hidden} onRetry={retry} />}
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
