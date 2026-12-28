// 托盘开合时资料库卡片的影子飞回动画（#418）。
import { useCallback, useEffectEvent, useLayoutEffect, useRef, type RefObject } from "react";
import { afterMotion, tokenMs } from "../ui/motion";
import { flipTransform } from "./core/motion";
import { reducedNow } from "../ui/reducedMotion";
import { findWallItem, type Box, type MasonryWallHandle } from "./core";
import type { OpenTraySpan } from "./imageSets";
import type { BrowserCard } from "./wallShared";

type Ghost = { card: BrowserCard; from: Box; image: HTMLImageElement };

export function useTrayGhosts({
  coreRef,
  shown,
  tray,
  openSet,
  setOpenSet,
  veiled,
  safeMode,
}: {
  coreRef: RefObject<MasonryWallHandle | null>;
  shown: BrowserCard[];
  tray: OpenTraySpan | null;
  openSet: string | null;
  setOpenSet: (key: string | null) => void;
  thumbnailPx: number;
  veiled: (card: BrowserCard) => boolean;
  safeMode: boolean;
}) {
  const live = useRef({ shown, tray });
  live.current = { shown, tray };
  const gather = useRef<{ stack: string; at: number; ghosts: Ghost[] } | null>(null);

  const openTray = useCallback(
    (card: BrowserCard) => {
      const set = card.set;
      if (!set) return;
      coreRef.current?.prepareTrayOpen(
        card.id,
        set.pages.map((page) => page.id),
      );
      setOpenSet(set.key);
    },
    [coreRef, setOpenSet],
  );

  const closeTray = useCallback(
    (keep?: string) => {
      const { shown, tray } = live.current;
      const core = coreRef.current;
      const snap = tray && core?.prepareTrayClose(keep);
      const el = core?.scroller();
      gather.current = null;
      if (tray && el && snap?.ghosts.length && !reducedNow()) {
        // 只索引挂载的页。托盘可有几千页，只有视口内的页飞回。
        const boxes = new Map(snap.ghosts.map(({ id, box }) => [id, box]));
        const ghosts: Ghost[] = [];
        for (const image of el.querySelectorAll<HTMLImageElement>("[data-tray-page] > img")) {
          const page = image.parentElement!.dataset;
          const card = shown[tray.at + Number(page.trayPage) - 1];
          const from = boxes.get(page.wallItem!);
          if (from && card && page.wallItem === card.id) ghosts.push({ card, from, image });
        }
        if (ghosts.length) gather.current = { stack: snap.hostId, at: tray.at, ghosts };
      }
      setOpenSet(null);
    },
    [coreRef, setOpenSet],
  );

  const isVeiled = useEffectEvent(veiled);
  useLayoutEffect(() => {
    const pending = gather.current;
    gather.current = null;
    const core = coreRef.current;
    const el = core?.scroller();
    const layout = core?.layout();
    if (!pending || openSet !== null || !el || !layout) return;
    const node = findWallItem(el, pending.stack);
    const host = el.querySelector<HTMLElement>(".wall-ghosts");
    if (!node || !host || live.current.shown[pending.at]?.id !== pending.stack) return;
    const box = layout.boxes[pending.at];
    const inset = parseFloat(node.style.getPropertyValue("--stack-inset")) || 0;
    const to = new DOMRect(box.x + inset, box.y + inset, box.w - inset * 2, box.h - inset * 2);
    if (to.width <= 0 || to.height <= 0) return;
    const duration = tokenMs("--t-slow");
    const batch = document.createDocumentFragment();
    for (const { card, from, image } of pending.ghosts.reverse()) {
      const ghost = document.createElement("div");
      ghost.className = "tray-ghost";
      ghost.style.cssText = `left:${to.x}px;top:${to.y}px;width:${to.width}px;height:${to.height}px;
        --from:${flipTransform(from, to)}`;
      const hidden = isVeiled(card);
      ghost.dataset.veiled = String(hidden);
      if (card.adult) ghost.dataset.adult = "";
      if (!hidden) {
        // 只复用已由 React 卸下的页，不移动仍在显示的节点。
        const img = image.isConnected ? (image.cloneNode(false) as HTMLImageElement) : image;
        img.alt = "";
        if (card.placeholder && !img.dataset.loaded) ghost.style.backgroundImage = `url("${card.placeholder}")`;
        ghost.append(img);
      }
      batch.append(ghost);
    }
    node.dataset.gathering = "";
    host.replaceChildren(batch);
    return afterMotion(duration, () => {
      delete node.dataset.gathering;
      host.replaceChildren();
    });
  }, [openSet, coreRef]);

  useLayoutEffect(() => {
    if (!safeMode) return;
    coreRef.current
      ?.scroller()
      ?.querySelectorAll<HTMLElement>(".tray-ghost[data-adult]")
      .forEach((ghost) => {
        ghost.dataset.veiled = "true";
        ghost.style.backgroundImage = "";
      });
  }, [safeMode, coreRef]);

  return { openTray, closeTray };
}
