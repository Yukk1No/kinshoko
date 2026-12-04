import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import type { ArtistSubscriptionsReceipt } from "../bindings/ArtistSubscriptionsReceipt";
import type { DesiredArtist } from "../bindings/DesiredArtist";
import type { DirectoryChange } from "../bindings/DirectoryChange";
import type { DirectoryIntent } from "../bindings/DirectoryIntent";
import type { DirectorySync } from "../bindings/DirectorySync";
import { invoke } from "./invoke";

// 统一画师目录：pixiv 关注与本机画师订阅合成的一份本地名单。要开着订阅、登录着，否则 reject
// （`subscriptionsOff` 或 `subscriptionSource`）。

/** 读目录：只读本地，不联网。`safeMode` 是界面的视角，后端与设置里的安全模式取并集。 */
export function artistDirectoryRead(safeMode: boolean): Promise<ArtistDirectorySnapshot> {
  return invoke<ArtistDirectorySnapshot>("artist_directory_read", { safeMode });
}

/** 读关注名单的意图；什么时候读、读哪一页由后端定。进度经 {@link onArtistDirectory} 推送。 */
export function artistDirectorySync(intent: DirectoryIntent): Promise<DirectorySync> {
  return invoke<DirectorySync>("artist_directory_sync", { intent });
}

/**
 * 让这些画师成为要的订阅状态，一批全做或全不做。界面读到的订阅已被别处改过时 reject
 * （`subscriptionUnknown` 或 `alreadySubscribed`），不覆盖。返回同一个写事务里读到的回执。
 */
export function artistSubscriptionsSet(
  desired: DesiredArtist[],
  safeMode: boolean,
): Promise<ArtistSubscriptionsReceipt> {
  return invoke<ArtistSubscriptionsReceipt>("artist_subscriptions_set", { desired, safeMode });
}

/** 目录变了（读到一页关注、订阅名单变了、在 Kinshoko 里写了关注）：带着账号与新的版本号。 */
export function onArtistDirectory(handler: (change: DirectoryChange) => void): Promise<UnlistenFn> {
  return listen<DirectoryChange>("artist-directory", (e) => handler(e.payload));
}
