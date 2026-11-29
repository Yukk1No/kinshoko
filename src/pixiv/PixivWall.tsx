import {
  type Ref,
  useCallback,
  useContext,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
} from "../wall/core";
import { CAP_RATIO, GAP, OVERSCAN, PAD, TARGET } from "../wall/wallShared";
import { usePixivInspectorContext, WallActiveContext } from "./PixivInspector";
import { PixivWallCard as Card } from "./PixivWallCard";
import { FullView, type MenuTarget, WorkMenu } from "./PixivWallParts";
import type { CollectedPages, CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { type BatchMode, workState } from "./workState";

export { FollowButton } from "./FollowButton";

/** 墙上的一段作品，例如关注的新作、推荐。段与段之间只留一点空隙，不放标题（#461 2026-11-18）。 */
export type WallSection = { key: string; works: PixivWork[] };

export type PixivWallHandle = {
  /** 滚到某一段的开头。 */
  scrollToSection: (key: string) => void;
};

type PixivWallItem = WallItem & { sectionKey: string; work: PixivWork };

/** 离墙底还剩多少像素时要下一页。 */
const NEAR_END = 1200;

const NOTHING_COLLECTED: CollectedPages = new Map();
const NOTHING_BUSY: ReadonlySet<string> = new Set();
const NOTHING_SELECTED: ReadonlySet<string> = new Set();

/**
 * 应用内浏览的墙（#733）：共用图片墙（`MasonryWall`）的一个 Adapter。选择、方向键、双击、Ctrl / Shift / Ctrl+A、
 * 空白处点击与右键都走共用契约：单击选中，再单击唯一选中的作品、双击、Enter 或右键“打开”看大图。选中的作品交给
 * 订阅页的详情面板。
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
  const [full, setFull] = useState<{ work: PixivWork; page: number } | null>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);

  // 安全模式开着时 pixiv 标为 R-18 的作品不显示（#461），选中的也随之放下。
  const shown = useMemo(
    () => sections.map((s) => ({ key: s.key, works: safe ? s.works.filter((w) => !w.explicit) : s.works })),
    [sections, safe],
  );

  const wallSections = useMemo<WallSectionInput<PixivWallItem>[]>(
    () =>
      shown.map((s) => ({
        key: s.key,
        items: s.works.map((work) => ({
          id: `${s.key}:${work.id}`,
          width: Math.max(1, work.width),
          height: Math.max(1, work.height),
          sectionKey: s.key,
          work,
        })),
      })),
    [shown],
  );
  const itemById = useMemo(
    () => new Map(wallSections.flatMap((s) => s.items.map((item) => [item.id, item] as const))),
    [wallSections],
  );

  // 选择里只留墙上还在的作品：重读、换安全模式后不在的那几件不进详情面板，也不进批量处理。
  const liveSelected = useMemo(() => {
    const next = new Set([...selected].filter((id) => itemById.has(id)));
    return next.size === selected.size ? selected : next;
  }, [selected, itemById]);
  const selectedWorks = useMemo(() => {
    const seen = new Set<string>();
    const works: PixivWork[] = [];
    for (const section of wallSections) {
      for (const item of section.items) {
        if (!liveSelected.has(item.id) || seen.has(item.work.id)) continue;
        seen.add(item.work.id);
        works.push(item.work);
      }
    }
    return works;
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

  const openWork = useCallback((work: PixivWork) => setFull({ work, page: 0 }), []);

  // 详情面板显示画师眼下看着的那面墙的选择。在绘制之前报：换了安全模式时面板不会先画一帧已经藏起的作品。
  const [owner] = useState(() => ({}));
  const report = inspector?.report;
  useLayoutEffect(() => {
    if (!report) return;
    report(owner, active ? { works: selectedWorks, open: openWork, onArtist } : null);
  }, [report, owner, active, selectedWorks, openWork, onArtist]);
  useLayoutEffect(() => () => report?.(owner, null), [report, owner]);

  const onCollectRef = useRef(onCollect);
  onCollectRef.current = onCollect;
  const collectViaRef = useCallback(
    (work: PixivWork, options?: CollectOptions) => onCollectRef.current?.(work, options),
    [],
  );

  const onContextTarget = useCallback((target: ContextTarget<PixivWallItem>) => {
    setMenu(
      target.kind === "items"
        ? { kind: "works", works: dedupe(target.items.map((item) => item.work)), point: target.point }
        : target,
    );
  }, []);

  const cardAdapter: WallCardAdapter<PixivWallItem> = {
    sameItem: (a, b) => a.work === b.work,
    renderKey: (item) => {
      const id = item.work.id;
      const state = workState(item.work, collected.get(id));
      const isCollected = state.collectedPages > 0 ? 1 : 0;
      const isAll = state.allCollected ? 1 : 0;
      const isBusy = busy.has(id) ? 1 : 0;
      const isPending = feedback?.bookmarkPending(id) ? 1 : 0;
      const isBookmarked = (feedback?.bookmarked(item.work) ?? item.work.bookmarked) ? 1 : 0;
      const canCollect = onCollect ? 1 : 0;
      const canBookmark = feedback ? 1 : 0;
      return `${isCollected}|${isAll}|${isBusy}|${isPending}|${isBookmarked}|${canCollect}|${canBookmark}`;
    },
    renderCard: ({ item, box, selected: on, itemProps }) => {
      const { work } = item;
      const state = workState(work, collected.get(work.id));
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
          onCollect={onCollect ? collectViaRef : undefined}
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
        suspended={!!full}
        selection={{
          selected: liveSelected,
          onSelectionChange: setSelected,
          // 用 Enter 打开没选中的作品（Tab 到了别处）时选择也换成它：看完回来焦点落在打开的那件。
          onActivate: (item) => {
            setSelected((prev) => (prev.size === 1 && prev.has(item.id) ? prev : new Set([item.id])));
            openWork(item.work);
          },
          hasContextMenu: true,
          onContextTarget,
        }}
        className="pw-wall"
        canvasClassName="pw-canvas"
        role="listbox"
        ariaLabel={t("browse.wall")}
        ariaMultiselectable
        renderScroller={(props, children) => (
          <div {...props} onContextMenu={(e) => e.preventDefault()}>
            {children}
          </div>
        )}
      />
      {menu && (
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
      {full && (
        <FullView
          work={full.work}
          page={full.page}
          collected={collected.get(full.work.id)?.has(full.page) ?? false}
          busy={busy.has(full.work.id)}
          onCollect={onCollect && ((from) => onCollect(full.work, { pages: [full.page], from }))}
          onPage={(page) => setFull({ ...full, page })}
          onClose={() => setFull(null)}
        />
      )}
    </div>
  );
}

function dedupe(works: PixivWork[]): PixivWork[] {
  const seen = new Set<string>();
  return works.filter((work) => !seen.has(work.id) && !!seen.add(work.id));
}
