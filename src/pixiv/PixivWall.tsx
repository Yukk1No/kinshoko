import { type ReactNode, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { type ContextTarget, MasonryWall, type MasonryWallHandle } from "../wall/core";
import { CAP_RATIO, GAP, OVERSCAN, PAD, TARGET } from "../wall/wallShared";
import { pixivCardAdapter } from "./pixivCardAdapter";
import { dedupe, type PixivWallItem, pageItemId, type WallSection, withoutExplicit } from "./pixivWallItems";
import { usePixivInspectorContext, WallActiveContext } from "./PixivInspector";
import { stackable } from "./PixivStack";
import { PixivViewer } from "./PixivViewer";
import { type MenuTarget, WorkMenu } from "./PixivWallParts";
import type { CollectedPages, CollectManyOptions, CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { usePixivSeal } from "./usePixivSeal";
import { usePixivSelectionContext } from "./selectionReporting";
import { usePixivTray } from "./usePixivTray";
import { usePixivViewing } from "./usePixivViewing";
import { type BatchMode, pageCollected } from "./workState";
import type { FeedInteraction } from "./usePixivFeed";

export { FollowButton } from "./FollowButton";
export type { WallSection } from "./pixivWallItems";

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
  interaction,
  sections,
  safe,
  density = TARGET,
  collected = NOTHING_COLLECTED,
  busy = NOTHING_BUSY,
  onCollect,
  onCollectMany,
  batching = false,
  onNearEnd,
  onArtist,
  header,
}: {
  sections: WallSection[];
  interaction?: FeedInteraction;
  safe: boolean;
  density?: number;
  /** 已收账本（收了哪几页、收进了哪些图库）。 */
  collected?: CollectedPages;
  busy?: ReadonlySet<string>;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  onCollectMany?: (works: PixivWork[], mode: BatchMode, options?: CollectManyOptions) => void;
  /** 一次批量处理还没做完。 */
  batching?: boolean;
  onNearEnd?: () => void;
  onArtist?: (artist: Artist) => void;
  /** 墙头：作品上方、作品列表之外的一块（共用墙的墙头插槽）。 */
  header?: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const inspector = usePixivInspectorContext();
  const active = useContext(WallActiveContext);
  const localWall = useRef<MasonryWallHandle>(null);
  const wallRef = interaction?.wall ?? localWall;
  const [selected, setSelected] = useState<ReadonlySet<string>>(NOTHING_SELECTED);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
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

  const { measuring, wallSections, itemById, openTray, trayConfig } = usePixivTray({ shown, wallRef, setSelected });
  const [owner] = useState(() => ({}));
  const trayId = useRef<string | null>(null);
  trayId.current = trayConfig?.hostId ?? null;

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

  // 查看器（#735）：先翻完这件作品的各页，再接着墙上的下一件；翻到哪一格，墙上的选择就换成哪一格。
  const viewing = usePixivViewing({
    sections: viewable,
    active,
    onNearEnd,
    select: (hostId, page) => setSelected(new Set([trayId.current === hostId ? pageItemId(hostId, page) : hostId])),
  });
  const { openWork, current: viewed } = viewing;
  viewerOpen.current = viewed !== null;
  const reportViewer = inspector?.reportViewer;
  useLayoutEffect(() => reportViewer?.(owner, viewed !== null), [reportViewer, owner, viewed]);
  useLayoutEffect(() => () => reportViewer?.(owner, false), [reportViewer, owner]);

  // 罗盘 Dock 的多选（#959）：作品选了两件及以上才接管；托盘里的页即使只选一页，也把按页收图交给它。
  const selectionContext = usePixivSelectionContext();
  const reportCompass = selectionContext?.report;
  useLayoutEffect(() => {
    if (!reportCompass) return;
    if (!active) {
      reportCompass(owner, null);
      return;
    }
    let next: import("./compass/types").CompassSelection | null = null;
    const clear = () => setSelected(new Set());
    if (selection.pages && selection.works[0]) {
      const work = selection.works[0];
      const pages = selection.pages;
      const receipt = collected.get(work.id);
      const allCollected = pages.every((page) => pageCollected(receipt, work.pages[page]?.sourcePage ?? page));
      next = {
        kind: "pages",
        count: pages.length,
        busy: batching || busy.has(work.id),
        allCollected,
        onCollect: () => onCollect?.(work, { pages, again: allCollected }),
        onCollectElsewhere: () => onCollect?.(work, { pages, choose: true }),
        onClear: clear,
      };
    } else if (selection.works.length > 1) {
      const works = selection.works;
      next = {
        kind: "works",
        count: works.length,
        busy: batching,
        onFavorite: () => onCollectMany?.(works, "favorite"),
        onCollect: () => onCollectMany?.(works, "collect"),
        onCollectElsewhere: () => onCollectMany?.(works, "collect", { choose: true }),
        onClear: clear,
      };
    }
    reportCompass(owner, next);
  }, [reportCompass, owner, active, selection, collected, batching, busy, onCollect, onCollectMany]);
  useLayoutEffect(() => () => reportCompass?.(owner, null), [reportCompass, owner]);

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

  const cardAdapter = pixivCardAdapter({
    collected,
    busy,
    feedback,
    canCollect: !!onCollect,
    onCollect: collectViaRef,
    measuring,
    arriving: seal.arriving,
    openTray,
  });

  return (
    <div
      className="pw-frame"
      onScrollCapture={interaction?.touch}
      onPointerOverCapture={interaction?.touch}
      onClickCapture={interaction?.touch}
      onKeyDownCapture={interaction?.touch}
      onPointerDownCapture={interaction?.touch}
    >
      <MasonryWall
        ref={wallRef}
        items={interaction ? wallSections[0]?.items : undefined}
        sections={interaction ? undefined : wallSections}
        cardAdapter={cardAdapter}
        density={density}
        gap={GAP}
        pad={PAD}
        capRatio={CAP_RATIO}
        overscan={OVERSCAN}
        animateReflow={!!interaction}
        smoothWheel={false}
        zoomable={false}
        holdReflow={inspector?.holdReflow ?? false}
        settle={inspector?.settle ?? null}
        hasMore={!!onNearEnd}
        nearEndOffset={NEAR_END}
        onNearEnd={onNearEnd}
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
        // 多选时角上的按钮藏起来（只改画布上的一个属性，不重画卡片）：几件一起处理走罗盘 Dock、详情面板与右键菜单。
        canvasData={{ "data-multi": liveSelected.size > 1 ? "" : undefined }}
        header={header}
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
