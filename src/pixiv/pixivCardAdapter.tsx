import type { PixivWork } from "../bindings/PixivWork";
import type { WallCardAdapter } from "../wall/core";
import type { PixivWallItem } from "./pixivWallItems";
import { PixivPageCard, PixivStackCount, pixivStackInset, stackable, stackFrame } from "./PixivStack";
import { PixivWallCard as Card } from "./PixivWallCard";
import type { CollectedPages, CollectOptions } from "./useCollect";
import type { Feedback } from "./useFeedback";
import { pageReceipt, workState } from "./workState";

/** 墙上一格要读的状态；每次渲染整份交进来，缓存键（`renderKey`）只认其中会改变这一格样子的几样。 */
export type PixivCardState = {
  collected: CollectedPages;
  busy: ReadonlySet<string>;
  feedback: Feedback | null;
  /** 墙收不收图；不收时卡片不给按钮。 */
  canCollect: boolean;
  /** 单件与按页收图现在不能点（登录过期或订阅关着）。 */
  collectDisabled?: boolean;
  onCollect: (work: PixivWork, options?: CollectOptions) => void;
  measuring: string | null;
  arriving: ReadonlySet<string>;
  openTray: (itemId: string, work: PixivWork) => void;
};

/** 订阅墙的格子（从 PixivWall.tsx 移出）：一件作品、一摞的封面，或托盘里的一页。 */
export function pixivCardAdapter(s: PixivCardState): WallCardAdapter<PixivWallItem> {
  const { collected, busy, feedback, measuring, arriving } = s;
  const badgeReceipt = ({ work, page }: PixivWallItem) => {
    const receipt = collected.get(work.id);
    return page === null ? receipt : pageReceipt(receipt, work.pages[page].sourcePage);
  };
  return {
    sameItem: (a, b) => a.work === b.work && a.page === b.page,
    renderKey: (item) => {
      const id = item.work.id;
      const receipt = badgeReceipt(item);
      // 收了几页（k/N 跟着变）、这一页收没收、是不是只知道作品级已收、收进了哪些库（悬停在图库标记上时写）。
      const state = workState(item.work, collected.get(id));
      const isCollected = item.page === null ? state.collectedPages : Number(!!receipt);
      const isAll = state.allCollected ? 1 : 0;
      const isUnverified = state.unverified ? 1 : 0;
      const names = receipt ? JSON.stringify([receipt.names, receipt.removed]) : "";
      const isBusy = busy.has(id) ? 1 : 0;
      const isPending = feedback?.bookmarkPending(id) ? 1 : 0;
      const isBookmarked = (feedback?.bookmarked(item.work) ?? item.work.bookmarked) ? 1 : 0;
      const canCollect = s.canCollect ? 1 : 0;
      const isCollectDisabled = s.collectDisabled ? 1 : 0;
      const canBookmark = !feedback ? 0 : feedback.expired ? 1 : 2;
      const removed = feedback?.removedBookmark(id) ? 1 : 0;
      const isMeasuring = measuring === item.id ? 1 : 0;
      const isArriving = arriving.has(id) ? 1 : 0;
      return `${isCollected}|${isAll}|${isBusy}|${isPending}|${isBookmarked}|${canCollect}|${isCollectDisabled}|${canBookmark}|${removed}|${isMeasuring}|${isArriving}|${isUnverified}|${names}`;
    },
    renderCard: ({ item, box, selected: on, trayIndex, itemProps, toggleSelect }) => {
      const { work } = item;
      if (item.page !== null && trayIndex > 0) {
        const receipt = badgeReceipt(item);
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
            collected={!!receipt}
            busy={busy.has(work.id)}
            collectDisabled={s.collectDisabled}
            receipt={receipt}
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
          state={state}
          receipt={collected.get(work.id)}
          busy={busy.has(work.id)}
          collectDisabled={s.collectDisabled}
          bookmarked={feedback?.bookmarked(work) ?? work.bookmarked}
          unbookmark={feedback?.unbookmark}
          pending={!!feedback && (feedback.expired || feedback.bookmarkPending(work.id))}
          removed={feedback?.removedBookmark(work.id) ?? false}
          arriving={arriving.has(work.id)}
          onCollect={s.canCollect ? s.onCollect : undefined}
          toggleSelect={toggleSelect}
          stack={
            stackable(work)
              ? {
                  ...stackFrame(work, box.w, box.h, inset),
                  count: (
                    <PixivStackCount
                      itemId={item.id}
                      work={work}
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
