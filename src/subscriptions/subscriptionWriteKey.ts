import type { Subscription } from "../bindings/Subscription";
import { pixivArtistKey } from "./pixivArtistId";

/** 就地订阅时同一个目标共用的写入锁：开关、“关注”与撤销提示不会同时给它加两条。 */
export function subscriptionWriteKey(target: Subscription["target"]): string {
  switch (target.kind) {
    case "pixivArtist":
      return pixivArtistKey(target.userId);
    case "pixivRanking":
      return target.explicit ? `ranking:${target.period}:explicit:${target.top}` : `ranking:${target.period}`;
    case "pixivBookmarks":
      return "bookmarks";
  }
}
