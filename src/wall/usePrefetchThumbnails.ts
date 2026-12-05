// 缩略图按滚动方向预取（#109）。
import { useCallback, useEffect, useRef } from "react";
import { thumbnailUrl } from "../ipc";
import { startupWallMounted } from "../startupGate";
import { SCROLLING_MS, type WallViewportInfo } from "./core";
import { visible } from "./layout";
import { createPrefetcher, decodeThumbnail, prefetchOrder } from "./prefetch";
import { cardThumbnail } from "./thumbnailTier";
import { PREFETCH_MAX, PREFETCH_PX, type BrowserCard } from "./wallShared";

export function usePrefetchThumbnails({ cards, thumbnailPx }: { cards: BrowserCard[]; thumbnailPx: number }) {
  const prefetcher = useRef<ReturnType<typeof createPrefetcher> | null>(null);
  const latest = useRef({ cards, thumbnailPx });
  latest.current = { cards, thumbnailPx };
  const lastViewport = useRef<WallViewportInfo | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const prefetch = createPrefetcher({ load: decodeThumbnail });
    prefetcher.current = prefetch;
    return () => {
      window.clearTimeout(timer.current);
      prefetch.dispose();
      prefetcher.current = null;
    };
  }, []);

  const syncPrefetch = useCallback((info: WallViewportInfo, curCards: BrowserCard[], curPx: number) => {
    window.clearTimeout(timer.current);
    const prefetch = prefetcher.current;
    prefetch?.want([]);
    if (!prefetch || !curCards.length || info.mount.bottom <= info.mount.top) return;
    startupWallMounted(visible(info.layout, info.mount.top, info.mount.bottom).length);
    if (info.landing || info.layout.boxes.length !== curCards.length) return;
    timer.current = window.setTimeout(() => {
      const order = prefetchOrder(info.layout, info.mount, info.scrollDirection, PREFETCH_PX).slice(0, PREFETCH_MAX);
      prefetch.want(order.map((i) => thumbnailUrl(cardThumbnail(curCards[i], curPx))));
    }, SCROLLING_MS);
  }, []);

  useEffect(() => {
    if (lastViewport.current) syncPrefetch(lastViewport.current, cards, thumbnailPx);
  }, [cards, thumbnailPx, syncPrefetch]);

  return useCallback(
    (info: WallViewportInfo) => {
      lastViewport.current = info;
      syncPrefetch(info, latest.current.cards, latest.current.thumbnailPx);
    },
    [syncPrefetch],
  );
}
