import { useCallback, useEffect, useRef } from "react";
import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import type { DesiredArtist } from "../bindings/DesiredArtist";
import type { DirectoryIntent } from "../bindings/DirectoryIntent";
import type { DirectorySync } from "../bindings/DirectorySync";
import { artistDirectoryRead, artistDirectorySync, artistSubscriptionsSet, onArtistDirectory } from "./artistDirectory";
import { createBackendMirror, type MirrorSnapshot } from "./backendMirror";
import { onSafeModeSetting } from "./tagsAndSearch";
import { useBackendMirror, useMirrorErrorReport } from "./useBackendMirror";

/**
 * 统一画师目录的唯一镜像。画师名录、速切托盘与单画师页都从这里读同一份快照，各取所需的字段。
 *
 * - 键是「账号 + 界面的安全模式视角」：换号或切换视角时换一个键，旧键的值不会出现在新账号下。
 * - 后端每次改动推 `{ ownerUserId, revision }`；只有比手里这份新的版本号才重读，同一账号以外的推送不理。
 * - 设置里的安全模式变了时全部重读（版本号不变，但预览要重新按安全模式取舍）。
 * - 写入成功后后端回完整快照，比手里这份不旧时直接接受，在途的旧读取盖不掉它。
 */
export type ArtistDirectoryKey = `${string}|${"safe" | "open"}`;

export function artistDirectoryKey(ownerUserId: string, safeMode: boolean): ArtistDirectoryKey {
  return `${ownerUserId}|${safeMode ? "safe" : "open"}`;
}

function parseKey(key: ArtistDirectoryKey): { owner: string; safeMode: boolean } {
  const at = key.lastIndexOf("|");
  return { owner: key.slice(0, at), safeMode: key.slice(at + 1) === "safe" };
}

/** 读回来的是别的账号的目录：读取途中换了号，按过期重读。 */
class OtherAccount extends Error {}

const artistDirectoryMirror = createBackendMirror<ArtistDirectoryKey, ArtistDirectorySnapshot>({
  read: async (key) => {
    const { owner, safeMode } = parseKey(key);
    const snapshot = await artistDirectoryRead(safeMode);
    if (snapshot.context.ownerUserId !== owner) throw new OtherAccount();
    return snapshot;
  },
  stale: (error) => error instanceof OtherAccount,
  listen: async (invalidate, _accept, activeKeys) => {
    const stops = await Promise.all([
      onArtistDirectory((change) => {
        for (const key of activeKeys()) {
          if (parseKey(key).owner !== change.ownerUserId) continue;
          const held = artistDirectoryMirror.snapshot(key).value;
          if (held && held.revision >= change.revision) continue;
          invalidate(key);
        }
      }),
      onSafeModeSetting(() => invalidate()),
    ]);
    return () => {
      for (const stop of stops) stop();
    };
  },
});

/**
 * 写入或其他入口拿到的完整快照：是这个键的账号、且不比手里的旧，才接受；否则不动。
 * 手里这份已按安全模式投影、送来的却没有时（写入途中开了安全模式），不接受，改为重读。
 */
export function acceptArtistDirectory(key: ArtistDirectoryKey, snapshot: ArtistDirectorySnapshot): void {
  if (snapshot.context.ownerUserId !== parseKey(key).owner) return;
  const held = artistDirectoryMirror.snapshot(key).value;
  if (held && held.revision > snapshot.revision) return;
  if (held?.context.safeMode && !snapshot.context.safeMode) {
    artistDirectoryMirror.invalidate(key);
    return;
  }
  artistDirectoryMirror.accept(key, snapshot);
}

export type ArtistDirectoryOptions = {
  /** 登录账号的 pixiv 用户 ID；没登录或订阅功能关着时为 null，不订阅、不读取。 */
  ownerUserId: string | null;
  /** 界面的安全模式视角。 */
  safeMode: boolean;
  /** 读取失败只报一次；打开时读关注名单的命令被拒时也报。 */
  report: (error: unknown) => void;
  /** 挂上时请后端按需读一次关注名单（默认开）。同一页上只需一处开着。 */
  ensureFresh?: boolean;
};

export type ArtistDirectory = MirrorSnapshot<ArtistDirectorySnapshot> & {
  /** 读关注名单的意图：完整核对或取消一轮。 */
  sync: (intent: DirectoryIntent) => Promise<DirectorySync>;
  /** 订阅、改设置或退订一批画师；成功后的快照直接进镜像。 */
  setSubscriptions: (desired: DesiredArtist[]) => Promise<ArtistDirectorySnapshot>;
};

const EMPTY_OWNER = "";

/** 统一画师目录。 */
export function useArtistDirectory({
  ownerUserId,
  safeMode,
  report,
  ensureFresh = true,
}: ArtistDirectoryOptions): ArtistDirectory {
  const enabled = ownerUserId !== null;
  const key = artistDirectoryKey(ownerUserId ?? EMPTY_OWNER, safeMode);
  const snapshot = useBackendMirror(artistDirectoryMirror, key, enabled);
  // 调用方每次渲染给的 report 可能是新函数；只取最新的那个，不让它带着重发核对。
  const reportRef = useRef(report);
  reportRef.current = report;
  const reportLatest = useCallback((error: unknown) => reportRef.current(error), []);
  useMirrorErrorReport(snapshot.error, reportLatest);
  // 打开时请后端看看关注名单过期没有；过期与否、读哪一页由后端定。按账号只发一次，不跟着推送或重渲染重发：
  // 上一轮失败时后端会重新开始，跟着重发就会每次失败都再请求一次。
  useEffect(() => {
    if (ownerUserId === null || !ensureFresh) return;
    artistDirectorySync({ kind: "ensureFresh" }).catch(reportLatest);
  }, [ownerUserId, ensureFresh, reportLatest]);
  const sync = useCallback((intent: DirectoryIntent) => artistDirectorySync(intent), []);
  const setSubscriptions = useCallback(
    async (desired: DesiredArtist[]) => {
      const next = await artistSubscriptionsSet(desired, safeMode);
      acceptArtistDirectory(key, next);
      return next;
    },
    [key, safeMode],
  );
  return { ...snapshot, sync, setSubscriptions };
}
