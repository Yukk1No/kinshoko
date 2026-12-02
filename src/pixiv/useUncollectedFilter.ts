import { useEffect, useMemo, useState } from "react";
import type { PixivWork } from "../bindings/PixivWork";
import type { FeedState } from "./usePixivFeed";
import type { CollectedPages, CollectLookup } from "./useCollect";
import { uncollected, workState } from "./workState";

/** 一轮里第一页回来以后，最多再自动读几页（#947：一轮最多 1 + 3 次请求）。 */
export const AUTO_PAGES = 3;
/** 这一轮找到这么多件未收的作品就不再自动往下读。 */
export const ENOUGH = 12;

type Round = {
  on: boolean;
  /** 这一轮读到第几页为止：读满了就关上读下一页的闸门，等画师点“继续加载”。 */
  endPages: number;
  /** 这一轮（从打开开关算起）放上墙的作品。已经在墙上的作品收齐了也不当场拿下，切换开关时才重新筛。 */
  admitted: Set<string>;
  /** 这一轮开始时墙上有几件。 */
  admittedAtStart: number;
};

/**
 * 我的收藏的“仅看未收”（#955）。未收是不是动图、还没有全页收齐的作品（一页没收与收了几页的都算）。
 *
 * - 已收标记还没读回来（含写入后正在重读）的作品先不放上墙；读失败的按未收显示，不卡住。
 * - 读下一页受一轮预算管着：第一页回来以后，这一轮找到的不够 `ENOUGH` 件时自动再读，最多再读 `AUTO_PAGES` 页；
 *   往下滚读的页同样算在这一轮里。正在等已收标记或这一轮读满时 `gateOpen` 为假，墙不该再要下一页。
 *   只有画师点“继续加载”（`more`）才开下一轮；换公开 / 非公开由调用方换一面新墙，预算从头算。
 * - 关着时什么都不筛，读页也不受预算管。
 */
export function useUncollectedFilter({
  on,
  active,
  feed,
  more,
  collected,
  lookup,
}: {
  on: boolean;
  /** 这面墙是不是画师眼下看着的那一面；藏着的墙不自动读。 */
  active: boolean;
  feed: FeedState;
  more: () => void;
  collected: CollectedPages;
  lookup: CollectLookup;
}) {
  const [round, setRound] = useState<Round>(() => ({
    on,
    endPages: 1 + AUTO_PAGES,
    admitted: new Set(),
    admittedAtStart: 0,
  }));
  // 拨了开关：重新筛一遍，按眼下读到的页再给一轮预算（还没读到第一页时，第一页也算在里面）。
  if (round.on !== on) {
    setRound({
      on,
      endPages: feed.pages + (feed.pages ? AUTO_PAGES : 1 + AUTO_PAGES),
      admitted: new Set(),
      admittedAtStart: 0,
    });
  }

  const works = useMemo(() => {
    if (!on) return feed.works;
    const shown: PixivWork[] = [];
    for (const work of feed.works) {
      if (round.admitted.has(work.id)) {
        shown.push(work);
        continue;
      }
      const state = workState(work, collected.get(work.id));
      if (state.animation) continue;
      const unreadable = lookup.unreadable.has(work.id);
      if (!unreadable && !lookup.resolved.has(work.id)) continue;
      if (unreadable || uncollected(state)) {
        // 放上墙就记下来：之后在这一轮里收齐了也留在原处，只换角标。
        round.admitted.add(work.id);
        shown.push(work);
      }
    }
    return shown;
  }, [on, feed.works, collected, lookup, round]);

  // 已经放上墙的作品不再等：重读中的账本只挡还没放上墙的作品，等新账本读好了才决定放不放。
  const checking =
    on &&
    feed.works.some(
      (work) =>
        work.kind !== "animation" &&
        !round.admitted.has(work.id) &&
        !lookup.resolved.has(work.id) &&
        !lookup.unreadable.has(work.id),
    );
  const exhausted = on && feed.pages >= round.endPages;
  const gateOpen = !on || (!checking && !exhausted);
  const found = round.admitted.size - round.admittedAtStart;

  const settled = !feed.loading && !feed.done && feed.error === null && feed.pages > 0;
  // 这一轮找到的还不够：自己接着读，不等墙够不够长。读满或在等已收标记时不读。
  useEffect(() => {
    if (on && active && gateOpen && settled && found < ENOUGH) more();
  }, [on, active, gateOpen, settled, found, more]);

  /** 这一轮读满了还没读到底：底下说一句，给“继续加载”。 */
  const paused = exhausted && !checking && settled ? { pages: feed.pages, found: found > 0 } : null;
  const resume = () => {
    setRound((r) => ({ ...r, endPages: feed.pages + 1 + AUTO_PAGES, admittedAtStart: r.admitted.size }));
    more();
  };

  return { works, checking, gateOpen, paused, resume };
}
