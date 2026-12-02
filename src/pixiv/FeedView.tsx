import { useContext, useMemo } from "react";
import type { Artist } from "../bindings/Artist";
import type { Feed } from "../bindings/Feed";
import { WallActiveContext } from "./PixivInspector";
import type { WallSection } from "./PixivWall";
import { usePixivFeed } from "./usePixivFeed";
import type { Collecting } from "./useCollect";
import { WallView } from "./WallView";

/** 一条作品流占满一面墙：新作、推荐、榜单、我的收藏、一位画师的作品。往下滚时读下一页。 */
export function FeedView({
  feed,
  safe,
  collecting,
  onArtist,
}: {
  feed: Feed;
  safe: boolean;
  collecting: Collecting;
  onArtist?: (artist: Artist) => void;
}) {
  const state = usePixivFeed(feed);
  // 藏起来保活的墙（新作、推荐里眼下没看的那面）不自己读下一页。
  const active = useContext(WallActiveContext);
  const sections = useMemo<WallSection[]>(() => [{ key: feed.kind, works: state.works }], [feed.kind, state.works]);
  const empty = state.done && !state.loading && !state.error && !state.works.length;
  return (
    // 换了流（例如换周榜）就换一面新墙：选择、详情与看全图都跟着旧作品走，不能留下来。
    <WallView
      key={JSON.stringify(feed)}
      sections={sections}
      safe={safe}
      collecting={collecting}
      status={{ loading: state.loading, failed: state.error, retry: state.retry, empty }}
      onNearEnd={active ? state.more : undefined}
      onArtist={onArtist}
    />
  );
}
