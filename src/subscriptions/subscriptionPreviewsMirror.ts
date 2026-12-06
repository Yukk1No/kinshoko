import { useLayoutEffect, useRef } from "react";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { oldImagesMirror, previewKey, previewMirror } from "../state/subscriptions";

/**
 * 概况镜像的 React 接缝。`ids` 为 null 表示名单还没读到，这时不订阅、不读取；`received` 与 `moves`
 * 变化时重读当前安全模式这一键。首次订阅或安全模式换键已经会发起新读取，不另外失效。
 */
export function useSubscriptionPreviews(safe: boolean, ids: string | null, received: unknown, moves: number) {
  const key = previewKey(safe);
  const mirror = useBackendMirror(previewMirror, key, ids !== null);
  const requested = useRef({ safe, ids, received, moves });
  useLayoutEffect(() => {
    const before = requested.current;
    requested.current = { safe, ids, received, moves };
    if (
      ids !== null &&
      before.ids !== null &&
      before.safe === safe &&
      (before.ids !== ids || before.received !== received || before.moves !== moves)
    )
      previewMirror.invalidate(key);
  }, [safe, ids, received, moves, key]);
  return mirror;
}

/** 旧库图镜像的 React 接缝。`targets` 为 null 表示名单还没读到，这时不订阅、不读取。 */
export function useSubscriptionOldImages(targets: string | null, received: unknown, moves: number) {
  const key = targets ?? "";
  const mirror = useBackendMirror(oldImagesMirror, key, targets !== null);
  const requested = useRef({ targets, received, moves });
  useLayoutEffect(() => {
    const before = requested.current;
    requested.current = { targets, received, moves };
    if (
      targets !== null &&
      before.targets !== null &&
      before.targets === targets &&
      (before.received !== received || before.moves !== moves)
    )
      oldImagesMirror.invalidate(key);
  }, [targets, received, moves, key]);
  return mirror;
}
