import { useLayoutEffect, useRef } from "react";
import type { OldImages } from "../bindings/OldImages";
import type { SubscriptionPreview } from "../bindings/SubscriptionPreview";
import { createBackendMirror } from "../ipc/backendMirror";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { subscriptionOldImages, subscriptionPreviews } from "../ipc/subscriptions";

/**
 * 订阅收图概况的后端镜像（#841）：以安全模式为键，两个消费者共用读取、代次防乱序与取消令牌。
 * 名单里的订阅 id 串、后台收图信号与移图计数是镜像外的重读信号；安全模式换键时旧键的读取不能晚到盖上来（#461）。
 */
type PreviewKey = "safe" | "unsafe";
const previewKey = (safe: boolean): PreviewKey => (safe ? "safe" : "unsafe");

const previewMirror = createBackendMirror<PreviewKey, ReadonlyMap<string, SubscriptionPreview>>({
  read: async (key) => {
    const found = await subscriptionPreviews(key === "safe");
    return new Map(found.map((preview) => [preview.subscriptionId, preview]));
  },
});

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

/**
 * 留在旧库、能移过来的图的后端镜像（#841）：键是 `订阅 id:资料库 id` 逗号串。资料库 id 也在键里，
 * 所以改了订阅以后收进的资料库会换键重读；后台收图信号与移图计数只让同一键失效。
 */
const oldImagesMirror = createBackendMirror<string, ReadonlyMap<string, OldImages[]>>({
  read: async (key) => {
    const ids = key ? key.split(",").map((target) => target.slice(0, target.lastIndexOf(":"))) : [];
    const found = await subscriptionOldImages(ids);
    const map = new Map<string, OldImages[]>();
    for (const old of found)
      if (old.movable > 0) map.set(old.subscriptionId, [...(map.get(old.subscriptionId) ?? []), old]);
    return map;
  },
});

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
