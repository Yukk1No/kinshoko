import { Users } from "kubai-icons-react/line";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import { clickSelection, emptySelectionModel, selectAllSelection, type SelectionModel } from "../ui/selectionModel";
import { takeFocus } from "./paperFlight";
import { useViewReady } from "./HeldViews";
import { WallActiveContext } from "./PixivInspector";
import { usePixivDensity } from "./density";
import { TARGET } from "../wall/wallShared";
import { noOverlayOpen } from "../keymap/overlay";
import { usePageKeymap } from "../keymap/usePageKeymap";
import { CreateLibraryDialog } from "../library/CreateLibrary";
import { sharedLibrary } from "./LibraryMenu";
import { useSubscriptionsContext } from "./useSubscriptions";
import { pixivArtistKey } from "../subscriptions/pixivArtistId";
import { useInspectorSlot, useSlotOwner } from "../wall/kit/inspectorSlot";
import type { CompassSelection } from "./compass/types";
import { usePixivSelectionReport } from "./selectionReporting";
import type { ArtistDirectoryControl } from "./useArtistDirectoryControl";
import type { ArtistDirectoryView } from "./useArtistDirectoryView";
import { ArtistDirectoryCard } from "./ArtistDirectoryCard";
import { ScrollArea } from "../ui/ScrollArea";
import { PixivEmpty, PixivStatus } from "./Status";

const GRID_GAP = 8;
/** 网格卡除作品以外的高（artist-directory.css）：上下内边距 12、名字 22、近况 20、两道行距 4。 */
const GRID_CHROME = 58;
/** 窄卡名字旁边放不下操作，操作另起一行：近况两行 30、操作 28，下内边距 8、多一道行距。 */
const NARROW_CHROME = 102;
/** 头像右边放得下近况与图库的最窄卡宽。 */
const NARROW = 240;
const LIST_GAP = 6;
const LIST_ROW = 48;
const OVERSCAN = 2;
const SELECT_ALL_KEYS = ["wall.selectAll"] as const;

export function useVirtualDirectory<T extends HTMLElement = HTMLUListElement>(
  ids: readonly string[],
  mode: "grid" | "list",
  density: number,
) {
  const active = useContext(WallActiveContext);
  const [element, setElement] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => setElement(node), []);
  const [box, setBox] = useState({ width: 0, height: 0, top: 0 });
  const scrollTop = useRef(0);
  const [range, setRange] = useState({ first: 0, last: OVERSCAN });
  const currentRange = useRef(range);
  useLayoutEffect(() => {
    if (!active || !element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const width = element.clientWidth;
      const height = element.clientHeight;
      const top = Number.parseFloat(style.paddingTop) || 0;
      setBox((prev) =>
        prev.width === width && prev.height === height && prev.top === top ? prev : { width, height, top },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active, element]);
  const padX = 32;
  let columns = 1;
  let rowHeight = LIST_ROW + LIST_GAP;
  let cardHeight = LIST_ROW;
  let narrow = false;
  if (mode === "grid") {
    const inner = Math.max(0, box.width - padX);
    columns = Math.max(1, Math.floor((inner + GRID_GAP) / (density + GRID_GAP)));
    const cardWidth = columns > 0 ? (inner - GRID_GAP * (columns - 1)) / columns : density;
    const thumbWidth = Math.max(1, (cardWidth - 16 - 6) / 3);
    narrow = cardWidth < NARROW;
    cardHeight = Math.ceil((thumbWidth * 4) / 3 + (narrow ? NARROW_CHROME : GRID_CHROME));
    rowHeight = cardHeight + GRID_GAP;
  }
  const rows = Math.ceil(ids.length / columns);
  // 同一排可能有好几位。只有实际滚动才改记排头，换排法写回的 scroll 事件不能覆盖原来的 ID。
  const anchor = useRef<{ id: string; index: number } | null>(null);
  const layout = useRef({ columns, rowHeight });
  const paused = useRef(false);
  // 逐像素记录实际位置，只有窗口上沿或下沿换行才重建卡片。
  const updateWindow = useCallback(
    (offset: number) => {
      scrollTop.current = offset;
      const visibleTop = Math.max(0, offset - box.top);
      const first = Math.max(0, Math.min(rows - 1, Math.floor(visibleTop / rowHeight)) - OVERSCAN);
      const last = Math.min(rows - 1, Math.ceil((visibleTop + box.height) / rowHeight) + OVERSCAN);
      if (currentRange.current.first === first && currentRange.current.last === last) return;
      currentRange.current = { first, last };
      setRange(currentRange.current);
    },
    [box, rowHeight, rows],
  );
  const onScroll = () => {
    if (!active || !element || element.scrollTop === scrollTop.current) return;
    const offset = element.scrollTop;
    // 还露着一点的那行也算，容许浏览器把位置舍入到最近的像素。
    const index = Math.floor((offset + 1) / rowHeight) * columns;
    anchor.current = ids[index] ? { id: ids[index], index } : null;
    updateWindow(offset);
  };
  useLayoutEffect(() => {
    if (!active) {
      paused.current = true;
      return;
    }
    if (paused.current && element) element.scrollTop = scrollTop.current;
    paused.current = false;
    const before = layout.current;
    layout.current = { columns, rowHeight };
    const saved = anchor.current;
    if (!element || !ids.length) {
      anchor.current = null;
      updateWindow(0);
      return;
    }
    if (saved) {
      const found = ids[saved.index] === saved.id ? saved.index : ids.indexOf(saved.id);
      // 原画师已移除时接着看原位的下一位，末尾则退一位。
      const index = found >= 0 ? found : Math.min(saved.index, ids.length - 1);
      anchor.current = { id: ids[index], index };
      if (found !== saved.index || before.columns !== columns || before.rowHeight !== rowHeight) {
        element.scrollTop = Math.floor(index / columns) * rowHeight;
      }
    }
    updateWindow(element.scrollTop);
  }, [active, element, ids, columns, rowHeight, updateWindow]);
  return {
    ref,
    element,
    onScroll,
    anchor,
    remember(id: string, index = ids.indexOf(id)) {
      if (element) scrollTop.current = element.scrollTop;
      anchor.current = { id, index };
    },
    columns,
    rowHeight,
    cardHeight,
    narrow,
    rows,
    ...range,
    totalHeight: rows > 0 ? rows * rowHeight - (mode === "grid" ? GRID_GAP : LIST_GAP) : 0,
    scrollToRow(row: number) {
      if (!element) return;
      element.scrollTop = box.top + Math.max(0, row * rowHeight - rowHeight);
    },
  };
}

/**
 * 统一画师名录（#970/M3）：网格与列表共享同一份目录行，按窗口渲染上千位画师。选择以画师 ID 记，
 * 因此已订阅与未订阅可以一起框进同一个批量订阅 Dock。
 */
export function ArtistIndex({
  control,
  view,
  onOpenArtist,
  onSettings,
  onAddArtist,
}: {
  control: ArtistDirectoryControl;
  view: ArtistDirectoryView;
  onOpenArtist: (artist: { userId: string; name: string }) => void;
  onSettings?: (subscription: Subscription) => void;
  /** 名录一位也没有时空状态里的“订阅画师”（同顶上岛里的 +）。 */
  onAddArtist?: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const density = Math.max(160, usePixivDensity() || TARGET);
  const rows = view.filtered;
  const ids = useMemo(() => rows.map((row) => row.userId), [rows]);
  const [selection, setSelection] = useState<{ model: SelectionModel; selected: Set<string> }>({
    model: emptySelectionModel,
    selected: new Set(),
  });
  const owner = useSlotOwner();
  const reportSelection = usePixivSelectionReport();
  const subs = useSubscriptionsContext();
  const [creatingLibrary, setCreatingLibrary] = useState<null | "subscribe" | "library">(null);
  /** 换到别处、只是还留着没退场时不接快捷键。 */
  const active = useContext(WallActiveContext);
  useViewReady(!!subs?.failed || !!control.rows || !!control.directory.error);
  const now = Date.now();
  const virtual = useVirtualDirectory(ids, view.mode, density);
  const opened = useRef<string | null>(null);
  const focusNext = useRef<string | null>(null);
  const activeArtist = useRef<string | null>(null);
  const keyboardEntry = useRef(false);

  usePageKeymap(SELECT_ALL_KEYS, () => setSelection((current) => selectAllSelection(current.model, ids)), {
    when: () => active && view.selecting && noOverlayOpen(),
  });

  useEffect(() => {
    // 名录去过就一直挂着：换到别处时照旧放下选中的画师。
    if (!active || !view.selecting) {
      setSelection((prev) =>
        prev.selected.size || prev.model !== emptySelectionModel
          ? { model: emptySelectionModel, selected: new Set() }
          : prev,
      );
    }
  }, [active, view.selecting]);

  const selectedRows = useMemo(
    () => (selection.selected.size ? rows.filter((row) => selection.selected.has(row.userId)) : []),
    [rows, selection.selected],
  );

  const compass = useMemo<CompassSelection | null>(() => {
    if (!active || !view.selecting || !selectedRows.length || subs?.failed) return null;
    const subscribedRows = selectedRows.filter((row) => row.subscription);
    const subscriptions = subscribedRows.map((row) => row.subscription!);
    return {
      kind: "artists",
      count: selectedRows.length,
      busy: control.busy || !control.ready || !!subs?.pending("library"),
      libraryId: subscriptions.length ? sharedLibrary(subscriptions) : null,
      subscribable: selectedRows.length - subscribedRows.length,
      unsubscribable: subscribedRows.length,
      onSubscribe: (libraryId) =>
        void control.subscribeRows(selectedRows, { libraryId, notify: true, bulk: true, createLibrary: false }),
      onPickLibrary: (libraryId) => void control.setLibraryMany(selectedRows, libraryId),
      onCreateSubscriptionLibrary: () => setCreatingLibrary("subscribe"),
      onCreateLibrary: () => setCreatingLibrary("library"),
      onUnsubscribe: () => void control.unsubscribeMany(subscribedRows),
      onClear: () => view.setSelecting(false),
    };
  }, [active, view.selecting, view.setSelecting, selectedRows, control, subs]);
  useInspectorSlot(reportSelection, owner, compass, null);

  useLayoutEffect(() => {
    if (!active) {
      focusNext.current = null;
      return;
    }
    const returning = opened.current;
    opened.current = null;
    // 原卡片的焦点由 ArtistCardFlight 交还；被删时才交给近邻。
    const neighbor = virtual.anchor.current?.id;
    if (returning && neighbor && returning !== neighbor && !ids.includes(returning)) {
      takeFocus(virtual.element?.querySelector<HTMLElement>(`[data-user-id="${neighbor}"]`));
    }
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    if (
      keyboardEntry.current &&
      (document.activeElement === document.body || virtual.element?.contains(document.activeElement))
    ) {
      virtual.element?.querySelector<HTMLElement>(`[data-user-id="${id}"]`)?.focus();
    }
  });

  useLayoutEffect(() => {
    const element = virtual.element;
    if (!active || !element || !keyboardEntry.current || document.activeElement !== document.body) return;
    if (!activeArtist.current || element.querySelector(`[data-user-id="${activeArtist.current}"]`)) return;
    // 后台不量尺寸，返回时才换列。锚点那张重挂后把焦点从列表交还。
    if (virtual.anchor.current?.id === activeArtist.current) focusNext.current = activeArtist.current;
    element.focus();
  });

  // 本机订阅名单是订阅事实；第一次就读不到时不能把整份名录当成未订阅摆出来。
  if (subs?.failed) return <PixivStatus page failed={subs.failed} retry={subs.retry} />;
  if (!control.rows) {
    if (control.directory.error)
      return <PixivStatus page failed={control.directory.error} retry={control.directory.retry} />;
    return <PixivStatus loading />;
  }
  if (rows.length === 0) {
    const none =
      control.rows.length === 0 &&
      view.relation === "all" &&
      !view.search.trim() &&
      !view.library &&
      view.quiet === "0";
    // 整页空状态，在顶上的筛选岛下面居中；一位也没有时给“订阅画师”，筛完了给“清空筛选”（有未订阅的匹配时再给看它们）。
    return (
      <PixivEmpty
        icon={<Users size={24} strokeWidth={1.75} trigger="none" />}
        title={none ? t("browse.noArtists") : t("browse.noFilteredArtists")}
        action={
          none ? (
            onAddArtist && (
              <button type="button" className="k-btn" onClick={onAddArtist}>
                <span className="k-label">{t("browse.addArtist")}</span>
              </button>
            )
          ) : (
            <>
              {view.unsubscribedMatches > 0 && (
                <button
                  type="button"
                  className="k-btn"
                  onClick={() => {
                    view.setLibrary("");
                    view.setQuiet("0");
                    view.setRelation("unsubscribed");
                  }}
                >
                  <span className="k-label">
                    {t("browse.showUnsubscribedMatches", { count: view.unsubscribedMatches })}
                  </span>
                </button>
              )}
              <button
                type="button"
                className="k-btn"
                onClick={() => {
                  view.setSearch("");
                  view.setLibrary("");
                  view.setQuiet("0");
                  view.setRelation("all");
                }}
              >
                <span className="k-label">{t("compass.clearFilter")}</span>
              </button>
            </>
          )
        }
      />
    );
  }

  const start = virtual.first * virtual.columns;
  const end = Math.min(rows.length, (virtual.last + 1) * virtual.columns);
  const visible = rows.slice(start, end);
  const byRow: DirectoryArtist[][] = [];
  for (let index = 0; index < visible.length; index += virtual.columns)
    byRow.push(visible.slice(index, index + virtual.columns));

  const choose = (row: DirectoryArtist, modifiers: Parameters<typeof clickSelection>[4] = {}) => {
    if (!view.selecting) {
      opened.current = row.userId;
      virtual.remember(row.userId);
      onOpenArtist(row);
      return;
    }
    setSelection((current) => clickSelection(current.model, ids, current.selected, row.userId, modifiers));
  };

  const focusMove = (from: string, key: string) => {
    const index = ids.indexOf(from);
    if (index < 0) return false;
    const step =
      key === "ArrowRight"
        ? 1
        : key === "ArrowLeft"
          ? -1
          : key === "ArrowDown"
            ? virtual.columns
            : key === "ArrowUp"
              ? -virtual.columns
              : 0;
    if (!step) return false;
    const target = Math.max(0, Math.min(ids.length - 1, index + step));
    const id = ids[target];
    const element = virtual.element?.querySelector<HTMLElement>(`[data-user-id="${id}"]`);
    // 边界上目标还是这张卡（例如首卡再按上）：卡片已被虚拟滚动卸载时仍要滚回恢复聚焦，
    // 不能把键吞掉后把焦点留在列表上。
    if (target === index) {
      if (!element) {
        focusNext.current = id;
        virtual.scrollToRow(Math.floor(target / virtual.columns));
      }
      return true;
    }
    if (element) {
      element.focus();
      element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      return true;
    }
    focusNext.current = id;
    virtual.scrollToRow(Math.floor(target / virtual.columns));
    return true;
  };

  return (
    <>
      <ScrollArea className="pw-dir-index-area">
        <ul
          ref={virtual.ref}
          className="pw-artist-index pw-dir-index"
          role="listbox"
          aria-label={t("browse.artists")}
          aria-multiselectable="true"
          tabIndex={-1}
          data-mode={view.mode}
          data-narrow={virtual.narrow || undefined}
          data-selecting={view.selecting || undefined}
          style={
            { "--pw-dir-columns": virtual.columns, "--pw-dir-card-h": `${virtual.cardHeight}px` } as React.CSSProperties
          }
          onScroll={virtual.onScroll}
          onFocusCapture={(event) => {
            const card = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-user-id]") : null;
            if (!card) return;
            activeArtist.current = card.dataset.userId ?? null;
            keyboardEntry.current = true;
          }}
          onBlurCapture={(event) => {
            if (!(event.relatedTarget instanceof Node) || !virtual.element) return;
            if (!virtual.element.contains(event.relatedTarget)) keyboardEntry.current = false;
          }}
          onKeyDown={(event) => {
            const card = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-user-id]") : null;
            const from = card?.dataset.userId ?? (event.target === event.currentTarget ? activeArtist.current : null);
            if (from && focusMove(from, event.key)) event.preventDefault();
          }}
        >
          <li className="pw-dir-virtual" aria-hidden="true" style={{ height: virtual.totalHeight }} />
          {byRow.map((line, rowIndex) => {
            const absolute = virtual.first + rowIndex;
            return (
              <li
                key={absolute}
                role="presentation"
                className="pw-dir-row"
                data-mode={view.mode}
                style={{ transform: `translateY(${absolute * virtual.rowHeight}px)`, height: virtual.cardHeight }}
              >
                {line.map((row) => (
                  <ArtistDirectoryCard
                    key={row.userId}
                    row={row}
                    mode={view.mode}
                    narrow={virtual.narrow}
                    selecting={view.selecting}
                    selected={selection.selected.has(row.userId)}
                    busy={control.pending(pixivArtistKey(row.userId)) || !control.ready}
                    oldCount={
                      row.subscription
                        ? (subs?.old.get(row.subscription.id)?.reduce((sum, old) => sum + old.movable, 0) ?? 0)
                        : 0
                    }
                    moveBusy={!!subs?.pending("library")}
                    now={now}
                    onOpen={() => choose(row)}
                    onToggleSelect={(modifiers) => choose(row, modifiers)}
                    onSubscribe={() => void control.subscribeRows([row], { notify: true })}
                    onMoveOld={() => row.subscription && void subs?.moveOld([row.subscription])}
                    onUnsubscribe={() => void control.unsubscribeArtist(row.userId, { notify: true })}
                    onSettings={onSettings}
                  />
                ))}
              </li>
            );
          })}
        </ul>
      </ScrollArea>
      {creatingLibrary && (
        <CreateLibraryDialog
          onClose={() => setCreatingLibrary(null)}
          onCreated={(library) => {
            const mode = creatingLibrary;
            setCreatingLibrary(null);
            if (mode === "subscribe")
              void control.subscribeRows(selectedRows, {
                libraryId: library.id,
                notify: true,
                bulk: true,
                createLibrary: false,
              });
            else void control.setLibraryMany(selectedRows, library.id, library.name);
          }}
        />
      )}
    </>
  );
}
