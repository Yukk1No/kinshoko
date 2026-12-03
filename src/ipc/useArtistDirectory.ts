import { useCallback, useEffect, useRef } from "react";
import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import type { DesiredArtist } from "../bindings/DesiredArtist";
import type { DirectoryIntent } from "../bindings/DirectoryIntent";
import type { DirectorySync } from "../bindings/DirectorySync";
import { artistDirectoryRead, artistDirectorySync, artistSubscriptionsSet, onArtistDirectory } from "./artistDirectory";
import { createBackendMirror, type MirrorSnapshot } from "./backendMirror";
import { isErrorCode } from "./commandError";
import { onSafeModeSetting } from "./tagsAndSearch";
import { useBackendMirror, useMirrorErrorReport } from "./useBackendMirror";

/**
 * 统一画师目录的唯一镜像。画师名录、速切托盘与单画师页都从这里读同一份快照，各取所需的字段。
 *
 * - 键是「账号 + 界面的安全模式视角」：换号或切换视角时换一个键，旧键的值不会出现在新账号下。
 * - 后端每次改动推 `{ ownerUserId, revision }`；只有比手里这份新、也比已经在读的版本新时才重读，
 *   同一账号以外的推送不理。
 * - 设置里的安全模式变了时全部重读（版本号不变，但预览要重新按安全模式取舍）。
 * - 写入成功后后端回完整快照，比手里这份不旧时直接接受，在途的旧读取盖不掉它。比已经通知到的版本旧、
 *   或写入途中设置里的安全模式变过时不接受：接受会作废正在读的那一份更新的目录。
 * - 写入报冲突（别处改过）时重读：后端没写，也就不会推版本号。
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

/** 每个账号已经通知到的最高版本号。镜像有订阅者时才记，最后一个订阅者离开时清掉。 */
const notified = new Map<string, number>();
/** 设置里的安全模式变过几次。 */
let settingGeneration = 0;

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
        const before = notified.get(change.ownerUserId) ?? -1;
        if (change.revision > before) notified.set(change.ownerUserId, change.revision);
        for (const key of activeKeys()) {
          if (parseKey(key).owner !== change.ownerUserId) continue;
          const { value: held, refreshing } = artistDirectoryMirror.snapshot(key);
          if (held && held.revision >= change.revision) continue;
          // 先到过更新的版本，那时开始的读取还在路上：它读到的不比这次旧，不用重开。
          if (change.revision <= before && refreshing) continue;
          invalidate(key);
        }
      }),
      onSafeModeSetting(() => {
        settingGeneration++;
        invalidate();
      }),
    ]);
    return () => {
      for (const stop of stops) stop();
      notified.clear();
    };
  },
});

/** 现在的安全模式设置代次；写入发出前记下，交给 {@link acceptArtistDirectory}。 */
export function artistDirectorySetting(): number {
  return settingGeneration;
}

/**
 * 写入或其他入口拿到的完整快照：是这个键的账号、且不比手里的旧，才接受；否则不动。
 * - 发出之后设置里的安全模式变过（`sentAtSetting` 不是现在的代次），或比已经通知到的版本旧：
 *   正在读的那一份更新，不接受，免得作废它；没有在读时重读。
 * - 手里这份已按安全模式投影、送来的却没有时（设置的推送还没到），不接受，改为重读。
 */
export function acceptArtistDirectory(
  key: ArtistDirectoryKey,
  snapshot: ArtistDirectorySnapshot,
  sentAtSetting: number = settingGeneration,
): void {
  const { owner } = parseKey(key);
  if (snapshot.context.ownerUserId !== owner) return;
  const { value: held, refreshing } = artistDirectoryMirror.snapshot(key);
  if (held && held.revision > snapshot.revision) return;
  const superseded = sentAtSetting !== settingGeneration || snapshot.revision < (notified.get(owner) ?? -1);
  if (superseded) {
    if (!refreshing) artistDirectoryMirror.invalidate(key);
    return;
  }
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
  /** 订阅、改设置或退订一批画师；成功后的快照直接进镜像，报冲突时重读后把失败交回。 */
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
      const sentAtSetting = artistDirectorySetting();
      try {
        const next = await artistSubscriptionsSet(desired, safeMode);
        acceptArtistDirectory(key, next, sentAtSetting);
        return next;
      } catch (error) {
        // 别处改过这些订阅：后端什么也没写、不会推版本号，自己重读最新的一份。
        if (isErrorCode(error, "subscriptionUnknown") || isErrorCode(error, "alreadySubscribed")) {
          artistDirectoryMirror.invalidate(key);
        }
        throw error;
      }
    },
    [key, safeMode],
  );
  return { ...snapshot, sync, setSubscriptions };
}
