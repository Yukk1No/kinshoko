import {
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import {
  type ContextTarget,
  MasonryWall,
  type MasonryWallHandle,
  type WallCardAdapter,
  type WallItem,
  type WallSectionInput,
  type WallTrayConfig,
} from "../wall/core";
import { TRAY_PAD } from "../wall/imageSets";
import { CAP_RATIO, GAP, OVERSCAN, PAD, TARGET } from "../wall/wallShared";
import { knownPageSizes, measurePageSizes, type PageSize } from "./pageSizes";
import { usePixivInspectorContext, WallActiveContext } from "./PixivInspector";
import { PixivPageCard, PixivStackCount, pixivStackInset, stackable, stackFrame } from "./PixivStack";
import { PixivWallCard as Card } from "./PixivWallCard";
import { PixivViewer } from "./PixivViewer";
import { type MenuTarget, WorkMenu } from "./PixivWallParts";
import type { CollectedPages, CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { usePixivSeal } from "./usePixivSeal";
import { usePixivViewing } from "./usePixivViewing";
import { type BatchMode, workState } from "./workState";

export { FollowButton } from "./FollowButton";

/** 墙上的一段作品，例如关注的新作、推荐。段与段之间只留一点空隙，不放标题（#461 2026-11-18）。 */
export type WallSection = { key: string; works: PixivWork[] };

export type PixivWallHandle = {
  /** 滚到某一段的开头。 */
  scrollToSection: (key: string) => void;
};

/** `page` 是托盘里的第几页（从 0 起）；不在托盘里的格子（单页作品、合着的一摞）为 null。 */
type PixivWallItem = WallItem & { sectionKey: string; work: PixivWork; page: number | null };

/** 托盘里各页的格子 id：第 1 页沿用这一摞的 id（共用墙的契约：托盘关上时选择与焦点落回这一摞）。 */
const pageItemId = (hostId: string, page: number) => (page === 0 ? hostId : `${hostId}:p${page}`);

/** 点托盘以外的这些地方也关托盘（同图片墙点顶栏）。 */
const TRAY_OUTSIDE = ".k-page-topbar, .k-page-subbar";

/** 离墙底还剩多少像素时要下一页。 */
const NEAR_END = 1200;

const NOTHING_COLLECTED: CollectedPages = new Map();
const NOTHING_BUSY: ReadonlySet<string> = new Set();
const NOTHING_SELECTED: ReadonlySet<string> = new Set();

/**
 * 应用内浏览的墙（#733）：共用图片墙（`MasonryWall`）的一个 Adapter。选择、方向键、双击、Ctrl / Shift / Ctrl+A、
 * 空白处点击与右键都走共用契约：单击选中，再单击唯一选中的作品、双击、Enter 或右键“打开”进查看器（#735，与图片页
 * 共用的查看器外壳）。选中的作品交给订阅页的详情面板。
 *
 * 多页作品叠成一摞（#734），规则同图片墙的图集：再单击、双击、Enter 或点张数开托盘，右键“打开”从第 1 页看；
 * 托盘里的页按页序排，打开一页就从那一页看。同一时刻只开一个托盘。
 */
export function PixivWall({
  sections,
  safe,
  density = TARGET,
  collected = NOTHING_COLLECTED,
  busy = NOTHING_BUSY,
  onCollect,
  onCollectMany,
  batching = false,
  onSection,
  onNearEnd,
  onArtist,
  handle,
}: {
  sections: WallSection[];
  safe: boolean;
  density?: number;
  collected?: CollectedPages;
  busy?: ReadonlySet<string>;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  onCollectMany?: (works: PixivWork[], mode: BatchMode) => void;
  /** 一次批量处理还没做完。 */
  batching?: boolean;
  onSection?: (key: string) => void;
  onNearEnd?: () => void;
  onArtist?: (artist: Artist) => void;
  handle?: Ref<PixivWallHandle>;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const inspector = usePixivInspectorContext();
  const active = useContext(WallActiveContext);
  const wallRef = useRef<MasonryWallHandle>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(NOTHING_SELECTED);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  /** 开着的托盘：哪一摞（格子 id），与打开时量好的各页尺寸。托盘开着时尺寸不再变，托盘外的格子不跳。 */
  const [tray, setTray] = useState<{ id: string; sizes: PageSize[] } | null>(null);
  /** 正在读各页尺寸、读好就开托盘的那一摞。 */
  const [measuring, setMeasuring] = useState<string | null>(null);

  // 安全模式开着时 pixiv 标为 R-18 的作品不显示（#461），选中的也随之放下。
  // 墙上的 R-18 作品随封印演出离开、回来（#737）；查看器的翻页顺序立刻按安全模式走。
  const viewerOpen = useRef(false);
  const seal = usePixivSeal({
    safe,
    active,
    scroller: () => wallRef.current?.scroller() ?? null,
    viewerOpen: () => viewerOpen.current,
  });
  const shown = useMemo(() => withoutExplicit(sections, seal.hideExplicit), [sections, seal.hideExplicit]);
  const viewable = useMemo(() => withoutExplicit(sections, safe), [sections, safe]);

  const { wallSections, trayAt } = useMemo(() => {
    let flat = 0;
    let at = -1;
    const list: WallSectionInput<PixivWallItem>[] = shown.map((s) => ({
      key: s.key,
      items: s.works.flatMap((work): PixivWallItem[] => {
        const id = `${s.key}:${work.id}`;
        if (tray?.id === id && stackable(work) && tray.sizes.length === work.pages.length) {
          at = flat;
          flat += work.pages.length;
          return tray.sizes.map((size, page) => ({
            id: pageItemId(id, page),
            width: size.width,
            height: size.height,
            sectionKey: s.key,
            work,
            page,
          }));
        }
        flat += 1;
        return [
          {
            id,
            width: Math.max(1, work.width),
            height: Math.max(1, work.height),
            inset: stackable(work) ? (columnWidth: number) => pixivStackInset(work, columnWidth) : undefined,
            sectionKey: s.key,
            work,
            page: null,
          },
        ];
      }),
    }));
    return { wallSections: list, trayAt: at };
  }, [shown, tray]);
  const itemById = useMemo(
    () => new Map(wallSections.flatMap((s) => s.items.map((item) => [item.id, item] as const))),
    [wallSections],
  );

  // 那一摞已不在结果里（换了安全模式、重读）：在渲染中就关上托盘、放下等着开的托盘，不留一帧打开着的状态。
  if (tray && trayAt < 0) setTray(null);
  if (measuring && !itemById.has(measuring)) setMeasuring(null);

  const [owner] = useState(() => ({}));
  const live = useRef({ tray, itemById });
  live.current = { tray, itemById };
  const openSeq = useRef(0);

  const cancelMeasure = useCallback(() => {
    openSeq.current += 1;
    setMeasuring(null);
  }, []);

  /** 开一摞的托盘。各页尺寸没量过时先读，读好了才开：托盘一次排好，不先按错的比例排再改。 */
  const openTray = useCallback((hostId: string, work: PixivWork) => {
    if (live.current.tray?.id === hostId) return;
    const seq = ++openSeq.current;
    const open = (sizes: PageSize[]) => {
      if (seq !== openSeq.current) return;
      setMeasuring(null);
      if (!live.current.itemById.has(hostId)) return;
      // 换一摞时，旧托盘里选中的页放下，只留它的封面（同图片墙）。
      const old = live.current.tray;
      if (old) setSelected((prev) => withoutPages(prev, old.id));
      wallRef.current?.prepareTrayOpen(
        hostId,
        sizes.map((_, page) => pageItemId(hostId, page)),
      );
      setTray({ id: hostId, sizes });
    };
    const sizes = knownPageSizes(work);
    if (sizes) {
      open(sizes);
      return;
    }
    setMeasuring(hostId);
    void measurePageSizes(work).then(open);
  }, []);

  // 等着开托盘时点到别处或按 Esc：不再打开。
  useEffect(() => {
    if (!measuring) return;
    const onDown = (e: PointerEvent) => {
      const at =
        e.target instanceof Element ? e.target.closest<HTMLElement>("[data-wall-item], [data-wall-control]") : null;
      if ((at?.dataset.wallItem ?? at?.dataset.wallControl) !== measuring) cancelMeasure();
    };
    // 键盘上除了在这一摞上再按 Enter，别的键（方向键、Tab、Esc……）都可能把焦点移走：同样不再打开。
    const onKey = (e: KeyboardEvent) => {
      const at =
        e.target instanceof Element ? e.target.closest<HTMLElement>("[data-wall-item], [data-wall-control]") : null;
      if (e.key !== "Enter" || (at?.dataset.wallItem ?? at?.dataset.wallControl) !== measuring) cancelMeasure();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [measuring, cancelMeasure]);

  const closeTray = useCallback(() => setTray(null), []);
  const trayConfig = useMemo<WallTrayConfig | null>(
    () =>
      tray && trayAt >= 0
        ? {
            hostId: tray.id,
            at: trayAt,
            count: tray.sizes.length,
            pad: TRAY_PAD,
            className: "wall-tray",
            onClose: closeTray,
            closeOutsideSelector: TRAY_OUTSIDE,
          }
        : null,
    [tray, trayAt, closeTray],
  );

  // 选择里只留墙上还在的格子：重读、换安全模式、托盘关上后不在的那几格不进详情面板，也不进批量处理。
  const liveSelected = useMemo(() => {
    const next = new Set([...selected].filter((id) => itemById.has(id)));
    return next.size === selected.size ? selected : next;
  }, [selected, itemById]);

  // 选中的都是托盘里的页时，详情面板按页显示；否则按作品（托盘外的格子或一摞代表整件作品）。
  const selection = useMemo(() => {
    const seen = new Set<string>();
    const works: PixivWork[] = [];
    const pages: number[] = [];
    let onlyPages = true;
    for (const section of wallSections) {
      for (const item of section.items) {
        if (!liveSelected.has(item.id)) continue;
        if (item.page === null) onlyPages = false;
        else pages.push(item.page);
        if (seen.has(item.work.id)) continue;
        seen.add(item.work.id);
        works.push(item.work);
      }
    }
    return { works, pages: onlyPages && pages.length ? pages : null };
  }, [wallSections, liveSelected]);

  useImperativeHandle(
    handle,
    () => ({
      scrollToSection: (key) => {
        wallRef.current?.scrollToSection(key);
      },
    }),
    [],
  );

  // 查看器（#735）：先翻完这件作品的各页，再接着墙上的下一件；翻到哪一格，墙上的选择就换成哪一格。
  const viewing = usePixivViewing({
    sections: viewable,
    active,
    onNearEnd,
    select: (hostId, page) =>
      setSelected(new Set([live.current.tray?.id === hostId ? pageItemId(hostId, page) : hostId])),
  });
  const { openWork, current: viewed } = viewing;
  viewerOpen.current = viewed !== null;
  const reportViewer = inspector?.reportViewer;
  useLayoutEffect(() => reportViewer?.(owner, viewed !== null), [reportViewer, owner, viewed]);
  useLayoutEffect(() => () => reportViewer?.(owner, false), [reportViewer, owner]);

  // 详情面板显示画师眼下看着的那面墙的选择。在绘制之前报：换了安全模式时面板不会先画一帧已经藏起的作品。
  const report = inspector?.report;
  useLayoutEffect(() => {
    if (!report) return;
    report(owner, active ? { works: selection.works, pages: selection.pages, open: openWork, onArtist } : null);
  }, [report, owner, active, selection, openWork, onArtist]);
  useLayoutEffect(() => () => report?.(owner, null), [report, owner]);

  const onCollectRef = useRef(onCollect);
  onCollectRef.current = onCollect;
  const collectViaRef = useCallback(
    (work: PixivWork, options?: CollectOptions) => onCollectRef.current?.(work, options),
    [],
  );

  const onContextTarget = useCallback((target: ContextTarget<PixivWallItem>) => {
    if (target.kind === "blank") {
      setMenu(target);
      return;
    }
    const pages = target.items.flatMap((item) => (item.page === null ? [] : [item.page]));
    setMenu(
      pages.length === target.items.length
        ? { kind: "pages", work: target.items[0].work, pages, point: target.point }
        : { kind: "works", works: dedupe(target.items.map((item) => item.work)), point: target.point },
    );
  }, []);

  const cardAdapter: WallCardAdapter<PixivWallItem> = {
    sameItem: (a, b) => a.work === b.work && a.page === b.page,
    renderKey: (item) => {
      const id = item.work.id;
      const pages = collected.get(id);
      const isCollected = (item.page === null ? (pages?.size ?? 0) > 0 : !!pages?.has(item.page)) ? 1 : 0;
      const isAll = workState(item.work, pages).allCollected ? 1 : 0;
      const isBusy = busy.has(id) ? 1 : 0;
      const isPending = feedback?.bookmarkPending(id) ? 1 : 0;
      const isBookmarked = (feedback?.bookmarked(item.work) ?? item.work.bookmarked) ? 1 : 0;
      const canCollect = onCollect ? 1 : 0;
      const canBookmark = feedback ? 1 : 0;
      const isMeasuring = measuring === item.id ? 1 : 0;
      const isArriving = seal.arriving.has(id) ? 1 : 0;
      return `${isCollected}|${isAll}|${isBusy}|${isPending}|${isBookmarked}|${canCollect}|${canBookmark}|${isMeasuring}|${isArriving}`;
    },
    renderCard: ({ item, box, selected: on, trayIndex, itemProps, toggleSelect }) => {
      const { work } = item;
      if (item.page !== null && trayIndex > 0) {
        return (
          <PixivPageCard
            key={item.id}
            itemProps={itemProps}
            work={work}
            page={item.page}
            left={box.x}
            top={box.y}
            width={box.w}
            height={box.h}
            on={on}
            collected={collected.get(work.id)?.has(item.page) ?? false}
            busy={busy.has(work.id)}
            toggleSelect={toggleSelect}
          />
        );
      }
      const state = workState(work, collected.get(work.id));
      const inset = stackable(work) ? pixivStackInset(work, box.w) : 0;
      return (
        <Card
          key={item.id}
          itemProps={itemProps}
          work={work}
          left={box.x}
          top={box.y}
          width={box.w}
          height={box.h}
          on={on}
          collected={state.collectedPages > 0}
          allCollected={state.allCollected}
          busy={busy.has(work.id)}
          bookmarked={feedback?.bookmarked(work) ?? work.bookmarked}
          arriving={seal.arriving.has(work.id)}
          onCollect={onCollect ? collectViaRef : undefined}
          stack={
            stackable(work)
              ? {
                  ...stackFrame(work, box.w, box.h, inset),
                  count: (
                    <PixivStackCount
                      itemId={item.id}
                      work={work}
                      left={box.x}
                      top={box.y}
                      inset={inset}
                      measuring={measuring === item.id}
                      onOpenTray={openTray}
                    />
                  ),
                }
              : undefined
          }
        />
      );
    },
  };

  return (
    <div className="pw-frame">
      <MasonryWall
        ref={wallRef}
        sections={wallSections}
        cardAdapter={cardAdapter}
        density={density}
        gap={GAP}
        pad={PAD}
        capRatio={CAP_RATIO}
        overscan={OVERSCAN}
        animateReflow={false}
        smoothWheel={false}
        zoomable={false}
        holdReflow={inspector?.holdReflow ?? false}
        settle={inspector?.settle ?? null}
        hasMore={!!onNearEnd}
        nearEndOffset={NEAR_END}
        onNearEnd={onNearEnd}
        onTopSectionChange={onSection}
        suspended={viewed !== null}
        tray={trayConfig}
        selection={{
          selected: liveSelected,
          onSelectionChange: setSelected,
          onActivate: (item) => {
            // 一摞：开托盘（同图片墙的图集）；托盘里的页与单页作品：看大图。
            if (item.page === null && stackable(item.work)) {
              openTray(item.id, item.work);
              return;
            }
            // 用 Enter 打开没选中的作品（Tab 到了别处）时选择也换成它：看完回来焦点落在打开的那件。
            setSelected((prev) => (prev.size === 1 && prev.has(item.id) ? prev : new Set([item.id])));
            viewing.open(`${item.sectionKey}:${item.work.id}`, item.page ?? 0);
          },
          hasContextMenu: true,
          onContextTarget,
        }}
        className="pw-wall"
        canvasClassName="pw-canvas"
        afterCanvas={createPortal(<div className="fx-layer" ref={seal.fxHost} aria-hidden="true" />, document.body)}
        role="listbox"
        ariaLabel={t("browse.wall")}
        ariaMultiselectable
        renderScroller={(props, children) => (
          <div {...props} onContextMenu={(e) => e.preventDefault()}>
            {children}
          </div>
        )}
      />
      {menu && !viewed && (
        <WorkMenu
          target={menu}
          collected={collected}
          busy={busy}
          onOpen={openWork}
          onCollect={onCollect}
          onCollectMany={onCollectMany}
          batching={batching}
          onArtist={onArtist}
          onSelectAll={() => wallRef.current?.selectAll()}
          onClose={() => setMenu(null)}
        />
      )}
      {viewed && (
        <PixivViewer
          work={viewed.work}
          page={viewed.page}
          position={viewing.position}
          onStep={viewing.step}
          onBack={viewing.close}
          collected={collected.get(viewed.work.id)}
          busy={busy.has(viewed.work.id)}
          onCollect={onCollect}
          onArtist={onArtist}
          inspectorOpen={inspector?.open ?? false}
          onToggleInspector={inspector?.toggle}
        />
      )}
    </div>
  );
}

function withoutExplicit(sections: WallSection[], hide: boolean): WallSection[] {
  return sections.map((s) => ({ key: s.key, works: hide ? s.works.filter((w) => !w.explicit) : s.works }));
}

function dedupe(works: PixivWork[]): PixivWork[] {
  const seen = new Set<string>();
  return works.filter((work) => !seen.has(work.id) && !!seen.add(work.id));
}

/** 选择里去掉这一摞托盘里的页，留下它的封面。 */
function withoutPages(selected: ReadonlySet<string>, hostId: string): ReadonlySet<string> {
  const prefix = `${hostId}:p`;
  const next = new Set([...selected].filter((id) => !id.startsWith(prefix)));
  return next.size === selected.size ? selected : next;
}
