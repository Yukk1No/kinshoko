import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { afterMotion, tokenMs } from "../ui/motion";
import { reducedNow } from "../ui/reducedMotion";
import { findWallItem, type Box, type MasonryWallHandle } from "./core";
import { flipTransform } from "./core/motion";
import type { OpenTraySpan } from "./imageSets";
import type { BrowserCard } from "./wallShared";

type Ghost = { card: BrowserCard; from: Box; image: HTMLImageElement };
type Options = {
  coreRef: RefObject<MasonryWallHandle | null>;
  shown: BrowserCard[];
  tray: OpenTraySpan | null;
  openSet: string | null;
  setOpenSet: (key: string | null) => void;
  thumbnailPx: number;
  veiled: (card: BrowserCard) => boolean;
  safeMode: boolean;
};

export function useTrayGhosts(options: Options) {
  const live = useRef(options);
  live.current = options;
  const { coreRef, openSet, safeMode } = options;
  const gather = useRef<{ stack: string; at: number; ghosts: Ghost[] } | null>(null);
  useLayoutEffect(() => {
    const pending = gather.current;
    gather.current = null;
    if (!pending || openSet !== null || reducedNow()) return;
    const { at, stack, ghosts } = pending;
    const core = coreRef.current;
    const el = core?.scroller();
    const box = core?.layout()?.boxes[at];
    const host = el?.querySelector<HTMLElement>(".wall-ghosts");
    const node = findWallItem(el, stack);
    if (!box || !host || !node || live.current.shown[at]?.id !== stack) return;
    const inset = parseFloat(node.style.getPropertyValue("--stack-inset")) || 0;
    const to = new DOMRect(box.x + inset, box.y + inset, box.w - inset * 2, box.h - inset * 2);
    if (to.width <= 0 || to.height <= 0) return;
    const duration = tokenMs("--t-slow");
    const batch = ghosts.reverse().map(({ card, from, image }) => {
      const ghost = document.createElement("div");
      ghost.className = "tray-ghost";
      ghost.style.cssText = `left:${to.x}px;top:${to.y}px;width:${to.width}px;height:${to.height}px;--from:${flipTransform(from, to)}`;
      ghost.dataset.veiled = String(live.current.veiled(card));
      if (card.adult) ghost.dataset.adult = "";
      if (ghost.dataset.veiled === "true") return ghost;
      const img = image.isConnected ? (image.cloneNode(false) as HTMLImageElement) : image;
      img.alt = "";
      if (card.placeholder && !img.dataset.loaded) ghost.style.backgroundImage = `url("${card.placeholder}")`;
      ghost.append(img);
      return ghost;
    });
    node.dataset.gathering = "";
    host.replaceChildren(...batch);
    return afterMotion(duration, () => {
      delete node.dataset.gathering;
      host.replaceChildren();
    });
  }, [openSet, coreRef]);

  useLayoutEffect(() => {
    const el = safeMode && coreRef.current?.scroller();
    if (!el) return;
    for (const ghost of el.querySelectorAll<HTMLElement>(".tray-ghost[data-adult]")) {
      ghost.dataset.veiled = "true";
      ghost.style.backgroundImage = "";
      ghost.replaceChildren();
    }
  }, [safeMode, coreRef]);

  return useMemo(
    () => ({
      openTray({ set, id }: BrowserCard) {
        if (!set) return;
        const pages = set.pages.map((page) => page.id);
        live.current.coreRef.current?.prepareTrayOpen(id, pages);
        live.current.setOpenSet(set.key);
      },
      closeTray(keep?: string) {
        const { shown, tray, coreRef, setOpenSet } = live.current;
        const core = coreRef.current;
        const snap = tray && core?.prepareTrayClose(keep);
        const el = core?.scroller();
        gather.current = null;
        if (tray && el && snap?.ghosts.length && !reducedNow()) {
          // Index only mounted pages. A tray can contain thousands of pages.
          const boxes = new Map(snap.ghosts.map(({ id, box }) => [id, box]));
          const ghosts: Ghost[] = [];
          for (const image of el.querySelectorAll<HTMLImageElement>("[data-tray-page] > img")) {
            const { wallItem, trayPage } = image.parentElement!.dataset;
            const card = shown[tray.at + Number(trayPage) - 1];
            const from = boxes.get(wallItem!);
            if (from && card?.id === wallItem) ghosts.push({ card, from, image });
          }
          if (ghosts.length) gather.current = { stack: snap.hostId, at: tray.at, ghosts };
        }
        setOpenSet(null);
      },
    }),
    [],
  );
}
