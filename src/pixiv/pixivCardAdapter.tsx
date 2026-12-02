import type { PixivWork } from "../bindings/PixivWork";
import type { WallCardAdapter } from "../wall/core";
import type { PixivWallItem } from "./pixivWallItems";
import { PixivPageCard, PixivStackCount, pixivStackInset, stackable, stackFrame } from "./PixivStack";
import { PixivWallCard as Card } from "./PixivWallCard";
import type { CollectedLibraries, CollectedPages, CollectOptions } from "./useCollect";
import type { Feedback } from "./useFeedback";
import { workState } from "./workState";

/** 墙上一格要读的状态；每次渲染整份交进来，缓存键（`renderKey`）只认其中会改变这一格样子的几样。 */
export type PixivCardState = {
  collected: CollectedPages;
  libraries: CollectedLibraries;
  busy: ReadonlySet<string>;
  feedback: Feedback | null;
  /** 墙收不收图；不收时卡片不给按钮。 */
  canCollect: boolean;
  onCollect: (work: PixivWork, options?: CollectOptions) => void;
  measuring: string | null;
  arriving: ReadonlySet<string>;
  openTray: (itemId: string, work: PixivWork) => void;
};

/** 订阅墙的格子（从 PixivWall.tsx 移出）：一件作品、一摞的封面，或托盘里的一页。 */
export function pixivCardAdapter(s: PixivCardState): WallCardAdapter<PixivWallItem> {
  const { collected, libraries, busy, feedback, measuring, arriving } = s;
  return {
    sameItem: (a, b) => a.work === b.work && a.page === b.page,
    renderKey: (item) => {
      const id = item.work.id;
      const pages = collected.get(id);
      // 收了几页（✓ k/N 跟着变）、这一页收没收、收进了哪些库（悬停在勾上时写）。
      const collectedPages = workState(item.work, pages).collectedPages;
      const isCollected =
        item.page === null ? collectedPages : pages?.has(item.work.pages[item.page].sourcePage) ? 1 : 0;
      const isAll = workState(item.work, pages).allCollected ? 1 : 0;
      const names = libraries.get(id)?.join("/") ?? "";
      const isBusy = busy.has(id) ? 1 : 0;
      const isPending = feedback?.bookmarkPending(id) ? 1 : 0;
      const isBookmarked = (feedback?.bookmarked(item.work) ?? item.work.bookmarked) ? 1 : 0;
      const canCollect = s.canCollect ? 1 : 0;
      const canBookmark = feedback ? 1 : 0;
      const isMeasuring = measuring === item.id ? 1 : 0;
      const isArriving = arriving.has(id) ? 1 : 0;
      return `${isCollected}|${isAll}|${isBusy}|${isPending}|${isBookmarked}|${canCollect}|${canBookmark}|${isMeasuring}|${isArriving}|${names}`;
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
            collected={collected.get(work.id)?.has(work.pages[item.page].sourcePage) ?? false}
            busy={busy.has(work.id)}
            libraries={libraries.get(work.id)}
            onCollect={s.canCollect ? s.onCollect : undefined}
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
          collectedPages={state.collectedPages}
          allCollected={state.allCollected}
          libraries={libraries.get(work.id)}
          busy={busy.has(work.id)}
          bookmarked={feedback?.bookmarked(work) ?? work.bookmarked}
          arriving={arriving.has(work.id)}
          onCollect={s.canCollect ? s.onCollect : undefined}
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
                      onOpenTray={s.openTray}
                    />
                  ),
                }
              : undefined
          }
        />
      );
    },
  };
}
