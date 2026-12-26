import { Users } from "kubai-icons-react/line";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import { clickSelection, emptySelectionModel, selectAllSelection, type SelectionModel } from "../ui/selectionModel";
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
import { usePixivSelectionContext } from "./selectionReporting";
import type { ArtistDirectoryControl } from "./useArtistDirectoryControl";
import type { ArtistDirectoryView } from "./useArtistDirectoryView";
import { ArtistDirectoryCard } from "./ArtistDirectoryCard";
import { ScrollArea } from "../ui/ScrollArea";
import { PixivEmpty, PixivStatus } from "./Status";

const GRID_GAP = 8;
const LIST_GAP = 6;
const LIST_ROW = 48;
const OVERSCAN = 2;
const SELECT_ALL_KEYS = ["wall.selectAll"] as const;

function useVirtualDirectory(count: number, mode: "grid" | "list", density: number) {
  const [element, setElement] = useState<HTMLUListElement | null>(null);
  const ref = useCallback((node: HTMLUListElement | null) => setElement(node), []);
  const [box, setBox] = useState({ width: 0, height: 0, top: 0, scrollTop: 0 });
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      setBox((prev) => ({
        ...prev,
        width: element.clientWidth,
        height: element.clientHeight,
        top: Number.parseFloat(style.paddingTop) || 0,
        scrollTop: element.scrollTop,
      }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  const onScroll = () => {
    if (element)
      setBox((prev) => (prev.scrollTop === element.scrollTop ? prev : { ...prev, scrollTop: element.scrollTop }));
  };
  const padX = 32;
  let columns = 1;
  let rowHeight = LIST_ROW + LIST_GAP;
  let cardHeight = LIST_ROW;
  if (mode === "grid") {
    const inner = Math.max(0, box.width - padX);
    columns = Math.max(1, Math.floor((inner + GRID_GAP) / (density + GRID_GAP)));
    const cardWidth = columns > 0 ? (inner - GRID_GAP * (columns - 1)) / columns : density;
    const thumbWidth = Math.max(1, (cardWidth - 16 - 6) / 3);
    cardHeight = Math.ceil((thumbWidth * 4) / 3 + 109);
    rowHeight = cardHeight + GRID_GAP;
  }
  const rows = Math.ceil(count / columns);
  // 换排法（卡片 / 列表）时不动画，只让原来最上面那位画师仍在最上面。
  // 换之前滚到哪用上次记下的：这时内容已经换好，现读 scrollTop 会先被压进变矮了的范围里。
  const drawn = useRef({ mode, columns, rowHeight, scrollTop: 0 });
  useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = { mode, columns, rowHeight, scrollTop: box.scrollTop };
    if (!element || before.mode === mode) return;
    // 还露着一点的那一行也算最上面。浏览器会把 scrollTop 舍到最近的像素，差不到 1 px 时算已经到了下一行。
    const top = Math.floor((before.scrollTop + 1) / before.rowHeight) * before.columns;
    element.scrollTop = Math.floor(top / columns) * rowHeight;
    setBox((prev) => ({ ...prev, scrollTop: element.scrollTop }));
  }, [element, mode, columns, rowHeight, box.scrollTop]);
  const visibleTop = Math.max(0, box.scrollTop - box.top);
  const first = Math.max(0, Math.floor(visibleTop / rowHeight) - OVERSCAN);
  const last = Math.min(rows - 1, Math.ceil((visibleTop + box.height) / rowHeight) + OVERSCAN);
  return {
    ref,
    element,
    onScroll,
    columns,
    rowHeight,
    cardHeight,
    rows,
    first,
    last,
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
  const owner = useRef<object>({});
  const reportSelection = usePixivSelectionContext()?.report;
  const subs = useSubscriptionsContext();
  const [creatingLibrary, setCreatingLibrary] = useState<null | "subscribe" | "library">(null);
  /** 换到别处、只是还留着没退场时不接快捷键。 */
  const active = useContext(WallActiveContext);
  useViewReady(!!subs?.failed || !!control.rows || !!control.directory.error);
  const now = Date.now();
  const virtual = useVirtualDirectory(rows.length, view.mode, density);
  const focusNext = useRef<string | null>(null);
  const activeArtist = useRef<string | null>(null);
  const keyboardEntry = useRef(false);

  usePageKeymap(SELECT_ALL_KEYS, () => setSelection((current) => selectAllSelection(current.model, ids)), {
    when: () => active && view.selecting && noOverlayOpen(),
  });

  useEffect(() => {
    // 名录去过就一直挂着：换到别处时照旧放下选中的画师。
    if (!active || !view.selecting) {
      setSelection({ model: emptySelectionModel, selected: new Set() });
      reportSelection?.(owner.current, null);
    }
  }, [active, view.selecting, reportSelection]);

  const selectedRows = useMemo(
    () => rows.filter((row) => selection.selected.has(row.userId)),
    [rows, selection.selected],
  );

  useEffect(() => {
    if (!active || !view.selecting || selection.selected.size === 0) {
      reportSelection?.(owner.current, null);
      return;
    }
    const subscribedRows = selectedRows.filter((row) => row.subscription);
    const subscriptions = subscribedRows.map((row) => row.subscription!);
    reportSelection?.(owner.current, {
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
    });
  }, [active, view, selection.selected.size, selectedRows, control, reportSelection, subs]);

  useEffect(
    () => () => {
      reportSelection?.(owner.current, null);
    },
    [reportSelection],
  );

  useLayoutEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    virtual.element?.querySelector<HTMLElement>(`[data-user-id="${id}"]`)?.focus();
  });

  useLayoutEffect(() => {
    const element = virtual.element;
    if (!element || !keyboardEntry.current || element.contains(document.activeElement)) return;
    if (!activeArtist.current || element.querySelector(`[data-user-id="${activeArtist.current}"]`)) return;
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
                    onOpen={() => onOpenArtist(row)}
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
