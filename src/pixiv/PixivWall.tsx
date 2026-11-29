import { useCallback, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import {
  MasonryWall,
  type MasonryWallHandle,
  type WallCardAdapter,
  type WallItem,
  type WallSectionInput,
} from "../wall/core";
import { CAP_RATIO, GAP, OVERSCAN, PAD, TARGET } from "../wall/wallShared";
import { PixivWallCard as Card } from "./PixivWallCard";
import { Band, CardMenu, FullView } from "./PixivWallParts";
import type { CollectedPages, CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";

export { FollowButton } from "./FollowButton";

/** 墙上的一段作品，例如关注的新作、推荐。段与段之间只留一点空隙，不放标题（#461 2026-11-18）。 */
export type WallSection = { key: string; works: PixivWork[] };

export type PixivWallHandle = {
  /** 滚到某一段的开头。 */
  scrollToSection: (key: string) => void;
};

type Selected = { section: string; id: string };
type PixivWallItem = WallItem & { sectionKey: string; work: PixivWork };

/** 离墙底还剩多少像素时要下一页。 */
const NEAR_END = 1200;
/** 展开的一格占视口高度的比例。 */
const BAND_SHARE = 0.72;

const NOTHING_COLLECTED: CollectedPages = new Map();
const NOTHING_BUSY: ReadonlySet<string> = new Set();

/**
 * 应用内浏览的墙 Adapter：消费共用 `MasonryWall` 的瀑布流分段与展开格（band）几何及虚拟挂载，
 * 保留现有单击原地展开与全图外部行为，为后续 `#733`–`#736` 迁移准备真实 seam。
 */
export function PixivWall({
  sections,
  safe,
  density = TARGET,
  collected = NOTHING_COLLECTED,
  busy = NOTHING_BUSY,
  onCollect,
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
  onSection?: (key: string) => void;
  onNearEnd?: () => void;
  onArtist?: (artist: Artist) => void;
  handle?: Ref<PixivWallHandle>;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const wallRef = useRef<MasonryWallHandle>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [full, setFull] = useState<{ work: PixivWork; page: number } | null>(null);
  const [menu, setMenu] = useState<{ work: PixivWork; x: number; y: number } | null>(null);
  const openMenu = useCallback((work: PixivWork, x: number, y: number) => setMenu({ work, x, y }), []);

  const shown = useMemo(
    () => sections.map((s) => ({ key: s.key, works: safe ? s.works.filter((w) => !w.explicit) : s.works })),
    [sections, safe],
  );

  const live = selected && shown.find((s) => s.key === selected.section)?.works.some((w) => w.id === selected.id);
  const current = live ? selected : null;

  const wallSections = useMemo<WallSectionInput<PixivWallItem>[]>(
    () =>
      shown.map((s) => {
        const at = current?.section === s.key ? s.works.findIndex((w) => w.id === current.id) : -1;
        return {
          key: s.key,
          items: s.works.map((work) => ({
            id: `${s.key}:${work.id}`,
            width: Math.max(1, work.width),
            height: Math.max(1, work.height),
            sectionKey: s.key,
            work,
          })),
          break:
            at >= 0
              ? {
                  kind: "band",
                  at,
                  height: (viewportHeight) => Math.max(240, Math.round(viewportHeight * BAND_SHARE)),
                }
              : null,
        };
      }),
    [shown, current],
  );

  const shownBySection = useMemo(() => new Map(shown.map((s) => [s.key, s.works])), [shown]);

  useImperativeHandle(
    handle,
    () => ({
      scrollToSection: (key) => {
        wallRef.current?.scrollToSection(key);
      },
    }),
    [],
  );

  const select = useCallback((section: string, id: string) => {
    setSelected((s) => (s?.section === section && s.id === id ? null : { section, id }));
  }, []);

  const step = useCallback(
    (delta: number) => {
      if (!current) return;
      const works = shownBySection.get(current.section) ?? [];
      const i = works.findIndex((w) => w.id === current.id) + delta;
      if (i >= 0 && i < works.length) setSelected({ section: current.section, id: works[i].id });
    },
    [current, shownBySection],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (full) return;
      if (e.key === "Escape" && current) {
        e.stopPropagation();
        setSelected(null);
      } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && current) {
        e.preventDefault();
        step(e.key === "ArrowRight" ? 1 : -1);
      }
    },
    [full, current, step],
  );

  const getScroller = useCallback(() => wallRef.current?.scroller() ?? null, []);
  const onCollectRef = useRef(onCollect);
  onCollectRef.current = onCollect;
  const collectViaRef = useCallback(
    (work: PixivWork, options?: CollectOptions) => onCollectRef.current?.(work, options),
    [],
  );

  const cardAdapter: WallCardAdapter<PixivWallItem> = {
    sameItem: (a, b) => a.work === b.work,
    renderKey: (item) => {
      const on = current?.section === item.sectionKey && current.id === item.work.id ? 1 : 0;
      const isCollected = (collected.get(item.work.id)?.size ?? 0) > 0 ? 1 : 0;
      const isBusy = busy.has(item.work.id) ? 1 : 0;
      const isPending = feedback?.bookmarkPending(item.work.id) ? 1 : 0;
      const canCollect = onCollect ? 1 : 0;
      return `${on}|${isCollected}|${isBusy}|${isPending}|${canCollect}`;
    },
    renderCard: ({ item, box, itemProps }) => {
      const { sectionKey, work } = item;
      const on = current?.section === sectionKey && current.id === work.id;
      return (
        <Card
          key={item.id}
          itemProps={itemProps}
          sectionKey={sectionKey}
          work={work}
          left={box.x}
          top={box.y}
          width={box.w}
          height={box.h}
          on={on}
          collected={(collected.get(work.id)?.size ?? 0) > 0}
          busy={busy.has(work.id)}
          onSelect={select}
          onCollect={onCollect ? collectViaRef : undefined}
          onMenu={openMenu}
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
        hasMore={!!onNearEnd}
        nearEndOffset={NEAR_END}
        onNearEnd={onNearEnd}
        onTopSectionChange={onSection}
        onContainerKeyDown={onKeyDown}
        className="pw-wall"
        canvasClassName="pw-canvas"
        role="region"
        ariaLabel={t("browse.wall")}
        renderBreak={(sec) => {
          if (!sec.layout.breakBox || current?.section !== sec.key) return null;
          const work = shownBySection.get(sec.key)?.find((w) => w.id === current.id);
          return (
            <Band
              key={`band:${sec.key}`}
              band={sec.layout.breakBox}
              top={sec.top}
              getScroller={getScroller}
              work={work}
              collected={collected.get(current.id)}
              busy={busy.has(current.id)}
              onCollect={onCollect}
              onArtist={onArtist}
              onClose={() => setSelected(null)}
              onStep={step}
              onFull={(target) => setFull({ work: target, page: 0 })}
            />
          );
        }}
      />
      {menu && (
        <CardMenu
          work={menu.work}
          point={menu}
          collected={collected.get(menu.work.id)}
          busy={busy.has(menu.work.id)}
          onCollect={onCollect}
          onArtist={onArtist}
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
