import { useBackendMirror } from "../ipc/useBackendMirror";
import { oldImagesMirror, previewKey, previewMirror } from "../state/subscriptions";

/**
 * 概况镜像的 React 接缝。`ids` 为 null 表示此刻用不到概况，这时不订阅、不读取；`ids`、`received` 与 `moves`
 * 变化时重读当前安全模式这一键。首次订阅或安全模式换键已经会发起新读取，不另外失效。
 */
export function useSubscriptionPreviews(safe: boolean, ids: string | null, received: unknown, moves: number) {
  return useBackendMirror(previewMirror, previewKey(safe), ids !== null, [ids, received, moves]);
}

/** 旧库图镜像的 React 接缝。`targets` 为 null 表示名单还没读到，这时不订阅、不读取。 */
export function useSubscriptionOldImages(targets: string | null, received: unknown, moves: number) {
  return useBackendMirror(oldImagesMirror, targets ?? "", targets !== null, [received, moves]);
}
