// 缩略图按滚动方向预取（#109）。
import { useCallback, useEffect, useRef } from "react";
import { thumbnailUrl } from "../ipc";
import { startupWallMounted } from "../startupGate";
import type { WallViewportInfo } from "./core";
import { visible } from "./layout";
import { createPrefetcher, decodeThumbnail, prefetchOrder } from "./prefetch";
import { cardThumbnail } from "./thumbnailTier";
import { PREFETCH_MAX, PREFETCH_PX, type BrowserCard } from "./wallShared";

export function usePrefetchThumbnails({ cards, thumbnailPx }: { cards: BrowserCard[]; thumbnailPx: number }) {
  const prefetcher = useRef<ReturnType<typeof createPrefetcher> | null>(null);
  const latest = useRef({ cards, thumbnailPx });
  latest.current = { cards, thumbnailPx };
  const lastViewport = useRef<WallViewportInfo | null>(null);

  useEffect(() => {
    const prefetch = createPrefetcher({ load: decodeThumbnail });
    prefetcher.current = prefetch;
    return () => {
      prefetch.dispose();
      prefetcher.current = null;
    };
  }, []);

  const syncPrefetch = useCallback((info: WallViewportInfo, curCards: BrowserCard[], curPx: number) => {
    if (!curCards.length || info.mount.bottom <= info.mount.top || info.layout.boxes.length !== curCards.length) {
      prefetcher.current?.want([]);
      return;
    }
    const order = prefetchOrder(info.layout, info.mount, info.scrollDirection, PREFETCH_PX).slice(0, PREFETCH_MAX);
    prefetcher.current?.want(order.map((i) => thumbnailUrl(cardThumbnail(curCards[i], curPx))));
    startupWallMounted(visible(info.layout, info.mount.top, info.mount.bottom).length);
  }, []);

  useEffect(() => {
    if (lastViewport.current) syncPrefetch(lastViewport.current, cards, thumbnailPx);
  }, [cards, thumbnailPx, syncPrefetch]);

  const onViewportChange = useCallback(
    (info: WallViewportInfo) => {
      lastViewport.current = info;
      syncPrefetch(info, latest.current.cards, latest.current.thumbnailPx);
    },
    [syncPrefetch],
  );
  const pauseWhile = useCallback((active: () => boolean) => prefetcher.current?.pauseWhile(active), []);
  return { onViewportChange, pauseWhile };
}
