import { useEffect, useEffectEvent, useRef } from "react";
import type { OpenInKinshoko } from "../bindings/OpenInKinshoko";
import { onOpenRequest, takeOpenRequest, workspaceCard } from "../ipc";
import { usePendingRequest } from "../ipc/usePendingRequest";
import type { BrowserCard } from "../wall/Wall";

/**
 * 查看器要的卡片：钉图菜单“在 Kinshoko 中打开”的参考图（参考视图），由后端与图片墙同样构成
 * （id 是字节身份、带全部来源），查看器里的整理（移到回收站等）按它核对来源。按当前安全模式读。
 */
export function referenceCard(libraryId: string, imageId: string, safe: boolean): Promise<BrowserCard> {
  return workspaceCard(libraryId, imageId, safe);
}

/** 托盘请求可能早于第一次订阅状态。只等这一份，后来的打开请求取代它。 */
export function useOpenInKinshoko(handle: (request: OpenInKinshoko) => void, subscriptionsLoading = false) {
  const pending = useRef(false);
  const deliver = useEffectEvent(handle);
  usePendingRequest(onOpenRequest, takeOpenRequest, (request) => {
    pending.current = request.kind === "subscriptions" && subscriptionsLoading;
    if (!pending.current) handle(request);
  });
  useEffect(() => {
    if (!subscriptionsLoading && pending.current) {
      pending.current = false;
      deliver({ kind: "subscriptions" });
    }
  }, [subscriptionsLoading]);
}
