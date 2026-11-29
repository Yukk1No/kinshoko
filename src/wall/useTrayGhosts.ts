// 托盘开合时资料库卡片的影子飞回动画（#418）。
import { useCallback, useLayoutEffect, useRef } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { thumbnailUrl } from "../ipc";
import { reducedNow } from "../ui/reducedMotion";
import { findWallItem, tokenEasing, tokenMs, type Box, type MasonryWallHandle } from "./core";
import type { OpenTraySpan } from "./imageSets";
import { cardThumbnail } from "./thumbnailTier";
import type { BrowserCard } from "./wallShared";

type Ghost = { card: BrowserCard; from: Box };

export function useTrayGhosts({
  coreRef,
  shown,
  tray,
  openSet,
  setOpenSet,
  thumbnailPx,
  veiled,
  safeMode,
}: {
  coreRef: RefObject<MasonryWallHandle | null>;
  shown: BrowserCard[];
  tray: OpenTraySpan | null;
  openSet: string | null;
  setOpenSet: Dispatch<SetStateAction<string | null>>;
  thumbnailPx: number;
  veiled: (card: BrowserCard) => boolean;
  safeMode: boolean;
}) {
  const live = useRef({ shown, tray, openSet, veiled, thumbnailPx });
  live.current = { shown, tray, openSet, veiled, thumbnailPx };
  const gather = useRef<{ stack: string; ghosts: Ghost[] } | null>(null);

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
      const { shown: curShown, tray: curTray, openSet: curOpenSet } = live.current;
      const el = coreRef.current?.scroller();
      if (curOpenSet === null || !curTray || !el) {
        setOpenSet(null);
        return;
      }
      const snap = coreRef.current?.prepareTrayClose(keep);
      if (!reducedNow() && snap && snap.ghosts.length) {
        const byId = new Map(curShown.slice(curTray.at, curTray.at + curTray.count).map((c) => [c.id, c]));
        gather.current = {
          stack: snap.hostId,
          ghosts: snap.ghosts.flatMap(({ id, box }) => {
            const card = byId.get(id);
            return card ? [{ card, from: box }] : [];
          }),
        };
      } else {
        gather.current = null;
      }
      setOpenSet(null);
    },
    [coreRef, setOpenSet],
  );

  const prevOpenSet = useRef(openSet);
  useLayoutEffect(() => {
    if (prevOpenSet.current === openSet) return;
    prevOpenSet.current = openSet;
    const pending = gather.current;
    gather.current = null;
    const core = coreRef.current;
    const el = core?.scroller();
    const layout = core?.layout();
    if (!pending || openSet !== null || !el || !layout) return;
    const node = findWallItem(el, pending.stack);
    const host = el.querySelector<HTMLElement>(".wall-ghosts");
    const index = live.current.shown.findIndex((card) => card.id === pending.stack);
    if (!node || !host || index < 0) return;
    const box = layout.boxes[index];
    const inset = node.querySelector<HTMLElement>("[data-wall-cover]")?.offsetLeft ?? 0;
    const to = { x: box.x + inset, y: box.y + inset, w: box.w - inset * 2, h: box.h - inset * 2 };
    const duration = tokenMs("--t-slow");
    const easing = tokenEasing("--spring");
    node.dataset.gathering = "";
    const flights: Animation[] = [];
    for (const { card, from } of [...pending.ghosts].reverse()) {
      const ghost = document.createElement("div");
      ghost.className = "tray-ghost";
      Object.assign(ghost.style, { left: `${to.x}px`, top: `${to.y}px`, width: `${to.w}px`, height: `${to.h}px` });
      const hidden = live.current.veiled(card);
      ghost.dataset.veiled = String(hidden);
      if (card.adult) ghost.dataset.adult = "";
      if (card.placeholder && !hidden) ghost.style.backgroundImage = `url("${card.placeholder}")`;
      const img = document.createElement("img");
      img.src = thumbnailUrl(cardThumbnail(card, live.current.thumbnailPx));
      img.alt = "";
      ghost.appendChild(img);
      host.appendChild(ghost);
      const flight = ghost.animate(
        [
          { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.w / to.w}, ${from.h / to.h})` },
          { transform: "none" },
        ],
        { duration, easing },
      );
      flight.onfinish = flight.oncancel = () => ghost.remove();
      flights.push(flight);
    }
    const landed = () => {
      delete node.dataset.gathering;
    };
    if (!flights.length) {
      landed();
      return;
    }
    const timer = window.setTimeout(landed, duration);
    return () => {
      clearTimeout(timer);
      landed();
      flights.forEach((flight) => flight.cancel());
    };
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
