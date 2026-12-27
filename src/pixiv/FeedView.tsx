import { type ReactNode, useContext, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { Feed } from "../bindings/Feed";
import { WallActiveContext } from "./PixivInspector";
import type { WallSection } from "./PixivWall";
import { usePixivFeed } from "./usePixivFeed";
import type { Collecting } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { useUncollectedFilter } from "./useUncollectedFilter";
import { WallView } from "./WallView";
import { BrowseOwner } from "./firstPage";

type FeedViewProps = {
  feed: Feed;
  safe: boolean;
  collecting: Collecting;
  onArtist?: (artist: Artist) => void;
  /** 墙头：画师页的卷首名片。空状态与读取失败都在它下面。 */
  header?: ReactNode;
  /** 我的收藏的“仅看未收”（#955）。拨开关不换墙：读到的页与滚动位置都留着。 */
  onlyUncollected?: boolean;
  /** 读完了一件也没有（或“仅看未收”筛完了）时墙上说什么（`PixivEmpty`）。 */
  empty: ReactNode;
};

/**
 * 一条作品流占满一面墙：新作、推荐、榜单、我的收藏、一位画师的作品。往下滚时读下一页。
 * 换了流（例如换周榜、换公开 / 非公开）就换一面新墙：选择、详情、看全图与“仅看未收”的预算都跟着旧作品走，不能留下来。
 * 开关安全模式不换墙：R-18 作品随封印演出离开、回来（usePixivSeal），墙上其余的作品与滚动位置都留着。
 */
export function FeedView(props: FeedViewProps) {
  const owner = useContext(BrowseOwner);
  return <FeedWall key={JSON.stringify([props.feed, owner])} {...props} />;
}

function FeedWall({
  feed,
  safe,
  collecting,
  onArtist,
  header,
  onlyUncollected = false,
  empty: emptyState,
}: FeedViewProps) {
  const { t } = useTranslation("subscriptions");
  const owner = useContext(BrowseOwner);
  // 藏起来保活的墙不自己翻页，也不在重新登录时续读。
  const active = useContext(WallActiveContext);
  const state = usePixivFeed(feed, null, !!owner && safe, active);
  // 读回来的作品按页交给已收账本，筛掉的也交：不问就永远不知道它收没收。墙换掉或卸载时交还。
  const { track } = collecting;
  useEffect(() => track(state.batches), [state.batches, track]);
  // 我的收藏里记下每件是公开还是非公开收藏的：取消收藏后“撤销”按原样收回去。
  const learnVisibility = useFeedbackContext()?.learnVisibility;
  const bookmarkedAs = feed.kind === "bookmarks" ? feed.private : null;
  useEffect(() => {
    if (bookmarkedAs !== null) learnVisibility?.(state.works, bookmarkedAs);
  }, [state.works, bookmarkedAs, learnVisibility]);
  const filter = useUncollectedFilter({
    on: onlyUncollected,
    active,
    feed: state,
    more: state.more,
    collected: collecting.collected,
    lookup: collecting.lookup,
  });
  const sections = useMemo<WallSection[]>(() => [{ key: feed.kind, works: filter.works }], [feed.kind, filter.works]);
  const empty = state.done && !state.loading && !state.error && !filter.checking && !filter.works.length;
  const { paused } = filter;
  return (
    <WallView
      interaction={state.interaction}
      sections={sections}
      safe={safe}
      collecting={collecting}
      status={{
        loading: state.loading || filter.checking,
        failed: state.error,
        retry: state.retry,
        done: state.done,
        resume: paused ? filter.resume : undefined,
        empty,
      }}
      onNearEnd={active && filter.gateOpen ? state.more : undefined}
      onArtist={onArtist}
      header={header}
      empty={emptyState}
      footer={
        paused && (
          <div className="pw-status" role="status">
            <span>
              {paused.found
                ? t("browse.checkedPages", { count: paused.pages })
                : t("browse.noMoreUncollected", { count: paused.pages })}
            </span>
            <button type="button" className="k-btn is-sm" onClick={filter.resume}>
              {t("browse.loadMore")}
            </button>
          </div>
        )
      }
    />
  );
}
