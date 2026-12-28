import { type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { MasonryWall, type MasonryWallHandle } from "../wall/core";
import { explicitSelection, useInspectorSlot, useSlotOwner, useWallContextMenu, useWallSelection } from "../wall/kit";
import { CAP_RATIO, GAP, OVERSCAN, PAD, TARGET } from "../wall/wallShared";
import { wallTiles } from "../viewer/tileAnchor";
import { ViewerLayer } from "../viewer/ViewerLayer";
import { pixivCardAdapter } from "./pixivCardAdapter";
import type { CompassSelection } from "./compass/types";
import { pageItemId, type WallSection, withoutExplicit } from "./pixivWallItems";
import { type InspectorReport, usePixivInspectorContext, WallActiveContext } from "./PixivInspector";
import { stackable } from "./PixivStack";
import { PixivViewer } from "./PixivViewer";
import { menuTarget, WorkMenu } from "./PixivWallParts";
import type { CollectedPages, CollectManyOptions, CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { usePixivSeal } from "./usePixivSeal";
import { usePixivSelectionReport } from "./selectionReporting";
import { usePixivTray } from "./usePixivTray";
import { usePixivViewing, type ViewedPage } from "./usePixivViewing";
import { type BatchMode, pageCollected } from "./workState";
import type { WallStatus } from "./WallView";
import type { FeedInteraction } from "./usePixivFeed";

export { FollowButton } from "./FollowButton";
export type { WallSection } from "./pixivWallItems";

/** 离墙底还剩多少像素时要下一页。 */
const NEAR_END = 1200;

const NOTHING_COLLECTED: CollectedPages = new Map();
const NOTHING_BUSY: ReadonlySet<string> = new Set();
const NOTHING_SELECTED: ReadonlySet<string> = new Set();

/** 查看器里的一页，带着它在墙上的格子 id。 */
type OpenedPage = ViewedPage & { id: string };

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
  collectDisabled = false,
  batchDisabled = false,
  status,
  onNearEnd,
  onArtist,
  header,
  empty,
  tail,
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
  /** 单件与按页收图现在不能点（`useCollect`）；浏览和选择照常。 */
  collectDisabled?: boolean;
  /** 几件一起收现在不能点（`useCollect`）；浏览和选择照常。 */
  batchDisabled?: boolean;
  status?: WallStatus;
  onNearEnd?: () => void;
  onArtist?: (artist: Artist) => void;
  /** 墙头：作品上方、作品列表之外的一块（共用墙的墙头插槽）。 */
  header?: ReactNode;
  /** 读完了一件也没有时代替作品列表的空状态（`PixivEmpty`）；墙头仍在它上面。 */
  empty?: ReactNode;
  /** 墙尾：接在作品后面、跟着墙一起滚的一块（读取状态）。墙的底内边距给 Dock 与浮岛让位，写在墙外面会被它们盖住。 */
  tail?: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const inspector = usePixivInspectorContext();
  const active = useContext(WallActiveContext);
  const localWall = useRef<MasonryWallHandle>(null);
  const wallRef = interaction?.wall ?? localWall;
  const [selected, setSelected] = useState<ReadonlySet<string>>(NOTHING_SELECTED);
  const menu = useWallContextMenu(menuTarget);
  // 安全模式开着时 pixiv 标为 R-18 的作品不显示（#461），选中的也随之放下。
  // 墙上的 R-18 作品随封印演出离开、回来（#737）；查看器的翻页顺序立刻按安全模式走。
  const viewerOpen = useRef(false);
  const seal = usePixivSeal({
    safe,
    active,
    scroller: () => wallRef.current?.scroller() ?? null,
    wall: () => wallRef.current,
    viewerOpen: () => viewerOpen.current,
  });
  const shown = useMemo(() => withoutExplicit(sections, seal.hideExplicit), [sections, seal.hideExplicit]);
  const viewable = useMemo(() => withoutExplicit(sections, safe), [sections, safe]);

  const { measuring, wallSections, itemById, openTray, trayConfig } = usePixivTray({
    shown,
    safe,
    wallRef,
    setSelected,
  });
  const owner = useSlotOwner();
  const trayId = useRef<string | null>(null);
  trayId.current = trayConfig?.hostId ?? null;

  // 选择里只留墙上还在的格子：重读、换安全模式、托盘关上后不在的那几格不进详情面板，也不进批量处理。
  const source = useMemo(() => explicitSelection(selected), [selected]);
  const picked = useWallSelection(source, wallSections, itemById);
  const liveSelected = picked.source.ids;
  // 第 1 页和封面共用 id。即使起飞前就关掉安全模式，也不恢复旧选区。
  if (safe && liveSelected !== selected) setSelected(liveSelected);

  // 选中的都是托盘里的页时，详情面板按页显示；否则按作品（托盘外的格子或一摞代表整件作品）。
  const selection = useMemo(() => {
    const seen = new Set<string>();
    const works: PixivWork[] = [];
    const pages: number[] = [];
    let onlyPages = true;
    for (const item of picked.items) {
      if (item.page === null) onlyPages = false;
      else pages.push(item.page);
      if (seen.has(item.work.id)) continue;
      seen.add(item.work.id);
      works.push(item.work);
    }
    return { works, pages: onlyPages && pages.length ? pages : null };
  }, [picked]);

  // 查看器（#735）：先翻完这件作品的各页，再接着墙上的下一件；翻到哪一格，墙上的选择就换成哪一格。
  const viewing = usePixivViewing({
    sections: viewable,
    active,
    onNearEnd,
    select: (hostId, page) => setSelected(new Set([trayId.current === hostId ? pageItemId(hostId, page) : hostId])),
  });
  const { openWork, current: viewed } = viewing;
  viewerOpen.current = viewed !== null;
  // 查看器层按格子 id 找起落点（#1107）：托盘开着时是那一页的格子；一摞合着时第 1 页落在这一摞上，
  // 翻到后面的页再关上就找不到格子，淡出而不是从第 N 页突然变成封面飞回。
  const opened = useMemo<OpenedPage | null>(
    () => (viewed ? { ...viewed, id: pageItemId(viewed.hostId, viewed.page) } : null),
    [viewed],
  );
  const frame = useRef<HTMLDivElement>(null);
  const locate = useMemo(() => wallTiles(() => frame.current), []);

  // 罗盘 Dock 的多选（#959）：作品选了两件及以上才接管；托盘里的页即使只选一页，也把按页收图交给它。
  const reportSelection = usePixivSelectionReport();
  const compass = useMemo<CompassSelection | null>(() => {
    if (!active) return null;
    const clear = () => setSelected(new Set());
    if (selection.pages && selection.works[0]) {
      const work = selection.works[0];
      const pages = selection.pages;
      const receipt = collected.get(work.id);
      const allCollected = pages.every((page) => pageCollected(receipt, work.pages[page]?.sourcePage ?? page));
      return {
        kind: "pages",
        count: pages.length,
        disabled: collectDisabled || batching || busy.has(work.id),
        allCollected,
        onCollect: () => onCollect?.(work, { pages, again: allCollected }),
        onCollectElsewhere: () => onCollect?.(work, { pages, choose: true }),
        onClear: clear,
      };
    }
    if (selection.works.length > 1) {
      const works = selection.works;
      return {
        kind: "works",
        count: works.length,
        disabled: batchDisabled,
        onFavorite: () => onCollectMany?.(works, "favorite"),
        onCollect: () => onCollectMany?.(works, "collect"),
        onCollectElsewhere: () => onCollectMany?.(works, "collect", { choose: true }),
        onClear: clear,
      };
    }
    return null;
  }, [active, selection, collected, batching, collectDisabled, batchDisabled, busy, onCollect, onCollectMany]);
  useInspectorSlot(reportSelection, owner, compass, null);

  // 详情面板显示画师眼下看着的那面墙的选择。在绘制之前报：换了安全模式时面板不会先画一帧已经藏起的作品。
  const details = useMemo<InspectorReport | null>(
    () => (active ? { works: selection.works, pages: selection.pages, onArtist } : null),
    [active, selection, onArtist],
  );
  useInspectorSlot(inspector?.report, owner, details, null);

  const onCollectRef = useRef(onCollect);
  onCollectRef.current = onCollect;
  const collectViaRef = useCallback(
    (work: PixivWork, options?: CollectOptions) => onCollectRef.current?.(work, options),
    [],
  );

  // 和释放时一样隐藏原卡与角标，仍能量到它的位置。退场只画模糊的影子。
  const hiddenCovers = useMemo(() => {
    if (!safe || seal.hideExplicit) return seal.arriving;
    return new Set(shown.flatMap((section) => section.works.filter((work) => work.explicit).map((work) => work.id)));
  }, [safe, seal.hideExplicit, seal.arriving, shown]);
  const cardAdapter = pixivCardAdapter({
    collected,
    busy,
    feedback,
    canCollect: !!onCollect,
    collectDisabled,
    onCollect: collectViaRef,
    measuring,
    arriving: hiddenCovers,
    openTray,
  });

  return (
    <div
      ref={frame}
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
            if (safe && item.work.explicit) return;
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
          onContextTarget: menu.onContextTarget,
        }}
        className="pw-wall"
        scrollAreaClassName="pw-wall-area"
        canvasClassName="pw-canvas"
        // 多选时角上的按钮藏起来（只改画布上的一个属性，不重画卡片）：几件一起处理走罗盘 Dock、详情面板与右键菜单。
        canvasData={{ "data-multi": liveSelected.size > 1 ? "" : undefined }}
        header={header}
        empty={empty}
        afterCanvas={
          <>
            {tail}
            {createPortal(
              <div
                className="fx-layer"
                ref={seal.fxHost}
                aria-hidden="true"
                style={{ filter: safe ? "blur(14px)" : undefined }}
              />,
              document.body,
            )}
          </>
        }
        role="listbox"
        ariaLabel={t("browse.wall")}
        ariaMultiselectable
        renderScroller={(props, children) => (
          <div {...props} onContextMenu={(e) => e.preventDefault()}>
            {children}
          </div>
        )}
      />
      {menu.target && !viewed && (
        <WorkMenu
          target={menu.target}
          collected={collected}
          busy={busy}
          onOpen={openWork}
          onCollect={onCollect}
          onCollectMany={onCollectMany}
          collectDisabled={collectDisabled}
          batchDisabled={batchDisabled}
          onArtist={onArtist}
          onSelectAll={() => wallRef.current?.selectAll()}
          onClose={menu.close}
        />
      )}
      <ViewerLayer opened={opened} locate={locate} isSealed={(page) => safe && page.work.explicit} instant={!active}>
        {(page) => (
          <PixivViewer
            work={page.work}
            page={page.page}
            position={viewing.position}
            status={viewing.atEnd ? status : undefined}
            onStep={viewing.step}
            onBack={viewing.close}
            collected={collected.get(page.work.id)}
            busy={busy.has(page.work.id)}
            collectDisabled={collectDisabled}
            onCollect={onCollect}
            onArtist={onArtist}
            inspectorOpen={inspector?.open ?? false}
            onToggleInspector={inspector?.toggle}
          />
        )}
      </ViewerLayer>
    </div>
  );
}
