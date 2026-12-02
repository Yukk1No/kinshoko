import type { ArtistDetail } from "../bindings/ArtistDetail";
import type { ArtistSummary } from "../bindings/ArtistSummary";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { ArtistsPage } from "../bindings/ArtistsPage";
import type { CollectSelection } from "../bindings/CollectSelection";
import type { Received } from "../bindings/Received";
import type { Resolution } from "../bindings/Resolution";
import type { ResolveTarget } from "../bindings/ResolveTarget";
import type { WorkPages } from "../bindings/WorkPages";
import type { Feed } from "../bindings/Feed";
import type { HandReport } from "../bindings/HandReport";
import type { PixivWork } from "../bindings/PixivWork";
import type { SaveDestination } from "../bindings/SaveDestination";
import type { WorksPage } from "../bindings/WorksPage";
import { invoke } from "./invoke";

// 应用内浏览（#461）。和查找画师一样：要开着订阅、登录着、不在退避中，否则 reject（`subscriptionSource`）。

/** 作品流的一页。`next` 为空时读第一页，否则原样交回上一页的 `next`。 */
export function subscriptionBrowse(feed: Feed, next: string | null = null): Promise<WorksPage> {
  return invoke<WorksPage>("subscription_browse", { feed, next });
}

/** 按 ID 读一个作品；搜索框认出作品链接或数字 ID 时直接打开。 */
export function subscriptionWork(illustId: string): Promise<PixivWork | null> {
  return invoke<PixivWork | null>("subscription_work", { illustId });
}

/** 按名字找画师的一页。 */
export function subscriptionSearchArtists(word: string, next: string | null = null): Promise<ArtistsPage> {
  return invoke<ArtistsPage>("subscription_search_artists", { word, next });
}

export function subscriptionCollect(
  work: PixivWork,
  destination: SaveDestination,
  selection: CollectSelection,
): Promise<HandReport> {
  return invoke<HandReport>("subscription_collect", { work, destination, selection });
}

export async function subscriptionCollected(works: WorkPages[]): Promise<Received[]> {
  const batches: WorkPages[][] = [];
  let batch: WorkPages[] = [];
  let total = 0;
  for (const work of works) {
    if (batch.length === 100 || (batch.length && total + work.pageCount > 65_536)) {
      batches.push(batch);
      batch = [];
      total = 0;
    }
    batch.push(work);
    total += work.pageCount;
  }
  if (batch.length) batches.push(batch);
  return (await Promise.all(batches.map((works) => invoke<Received[]>("subscription_collected", { works })))).flat();
}

export function subscriptionResolveCollectedReference(target: ResolveTarget, safeMode: boolean): Promise<Resolution> {
  return invoke<Resolution>("subscription_resolve_collected_reference", { target, safeMode });
}

export function subscriptionArtistSummaries(userIds: string[]): Promise<ArtistSummary[]> {
  return invoke<ArtistSummary[]>("subscription_artist_summaries", { userIds });
}

export function subscriptionArtistProfile(userId: string): Promise<ArtistDetail> {
  return invoke<ArtistDetail>("subscription_artist_profile", { userId });
}

/** pixiv 收藏或取消收藏一个作品（#461 第 5 步）。`private` 只在收藏时有用。取消收藏不动资料库里的图。 */
export function subscriptionSetBookmark(illustId: string, on: boolean, isPrivate: boolean): Promise<void> {
  return invoke<void>("subscription_set_bookmark", { illustId, on, private: isPrivate });
}

/** 在 pixiv 上关注或取消关注一位画师（#461 第 5 步）。只写 pixiv，不增删订阅。 */
export function subscriptionSetFollow(userId: string, on: boolean): Promise<void> {
  return invoke<void>("subscription_set_follow", { userId, on });
}

const IMAGE_HOST = "https://i.pximg.net/";

/** pixiv 图片地址换成后端转发的地址（`pximg` 协议）；不是 pixiv 图片主机上的地址时为空。 */
export function pixivImageSrc(url: string): string | null {
  if (!url.startsWith(IMAGE_HOST)) return null;
  return convertFileSrc("", "pximg") + url.slice(IMAGE_HOST.length);
}
