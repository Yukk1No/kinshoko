import type { PixivWork } from "../bindings/PixivWork";
import type { WorksPage } from "../bindings/WorksPage";
import { fakeBackend } from "../test/backend";

// 订阅页主区测试共用的作品与后端：新作读三页（第一页有一摞、一件 R-18），推荐一页。

export function work(id: string, extra: Partial<PixivWork> = {}): PixivWork {
  const page = {
    preview: `https://i.pximg.net/c/540x540_70/img-master/${id}_p0.jpg`,
    large: `https://i.pximg.net/c/600x1200_90/img-master/${id}_p0.jpg`,
    sourcePage: 0,
    original: `https://i.pximg.net/img-original/${id}_p0.png`,
  };
  return {
    id,
    kind: "illustration",
    title: `作品${id}`,
    artist: { userId: "9", name: "画师" },
    tags: [{ name: "オリジナル" }],
    explicit: false,
    width: 1000,
    height: 1400,
    pageCount: 1,
    pagesComplete: true,
    pages: [page],
    postedAt: 0,
    bookmarked: false,
    followed: false,
    pageUrl: `https://www.pixiv.net/artworks/${id}`,
    ...extra,
  };
}

/** 新作读了几页；每个测试重新开始数。 */
export const homeFeed = { followingPages: 0 };

export function homeBackend() {
  homeFeed.followingPages = 0;
  return fakeBackend.typed({
    subscription_collected: [],
    subscription_artist_profile: (args) => ({
      kind: "fresh",
      artist: { userId: args.userId, name: null, avatar: null },
      bio: null,
    }),
    subscription_browse: (args) => {
      const feed = args.feed as { kind: string };
      if (feed.kind === "recommended") return { works: [work("50"), work("51")], next: null } satisfies WorksPage;
      homeFeed.followingPages += 1;
      const page = homeFeed.followingPages;
      const next = page < 3 ? `https://app-api.pixiv.net/v2/illust/follow?offset=${page * 30}` : null;
      if (page > 1) {
        // 后面几页里偶尔又有第一页的作品，只留第一次出现的那一份。
        const base = page * 10;
        return { works: [work(String(base)), work(String(base + 1)), work("1")], next } satisfies WorksPage;
      }
      return {
        works: [
          work("1"),
          work("2", { explicit: true }),
          work("3", {
            pageCount: 2,
            pages: [work("3").pages[0], { ...work("3").pages[0], sourcePage: 1 }],
            tags: [{ name: "鳴潮" }, { name: "鸣潮" }, { name: "鸣潮同人" }],
            displayTags: ["鳴潮", "鸣潮同人"],
          }),
          work("10"),
          work("11"),
        ],
        next,
      } satisfies WorksPage;
    },
  });
}
