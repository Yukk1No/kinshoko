import { useLayoutEffect, useRef, useState } from "react";
import { SAFE_REFLOW, sealBook, useSealLayer, visibleTargets } from "../shell/sealfx";
import { reducedNow, useReducedMotion } from "../ui/reducedMotion";
import type { MasonryWallHandle } from "../wall/core";

// Only explicit covers leave the feed. Tray pages disappear immediately on the safe commit.
const covers = (root: HTMLElement | null) =>
  visibleTargets(root, ".pw-card[data-explicit]:not(.is-tray-page)", "work", "img");

export function usePixivSeal({
  safe,
  active,
  scroller,
  wall,
  viewerOpen,
}: {
  safe: boolean;
  /** 这面墙是不是画师眼下看着的那面；藏着的墙卡片仍有尺寸，演出会把 R-18 预览画到当前去处上面。 */
  active: boolean;
  /** 墙的滚动容器（找屏幕上的卡片）。 */
  scroller: () => HTMLElement | null;
  /** 墙：R-18 作品离开、回来时其余卡片滑到新位置。 */
  wall: () => MasonryWallHandle | null;
  /** 查看器开着时不演（同图片墙）。 */
  viewerOpen: () => boolean;
}) {
  const [hideExplicit, setHideExplicit] = useState(safe);
  const { fx, fxHost, arriving, reset, release } = useSealLayer();
  const last = useRef(safe);
  const [pending, setPending] = useState<DOMRect | null>(null);
  const reduced = useReducedMotion();

  // biome-ignore lint/correctness/useExhaustiveDependencies: run on a safety or visibility change, not on wall renders
  useLayoutEffect(() => {
    const changed = last.current !== safe;
    last.current = safe;
    if (!changed && active && !reduced) return;
    const w = wall();
    const f = fx.current;
    w?.scheduleReflow(null);
    reset();
    setPending(null);
    const book = active && !viewerOpen() && !reducedNow() && sealBook();
    if (!f || !book) {
      f?.clear();
      setHideExplicit(safe);
      return;
    }
    if (!safe) {
      w?.scheduleReflow(SAFE_REFLOW.release);
      w?.prepareReflow();
      setHideExplicit(false);
      setPending(book);
      return;
    }
    const targets = covers(scroller());
    if (!targets.length) {
      f.clear();
      setHideExplicit(true);
      return;
    }
    f.seal(targets, book);
    w?.scheduleReflow(SAFE_REFLOW.seal);
    const timer = window.setTimeout(() => {
      wall()?.prepareReflow();
      setHideExplicit(true);
    }, SAFE_REFLOW.seal.delay);
    return () => window.clearTimeout(timer);
  }, [safe, active, reduced]);

  // Wait for the commit restoring the covers. Reuse the book measured before the wall reflow.
  useLayoutEffect(() => {
    if (!pending || safe || hideExplicit || !active || reduced || !fx.current) return;
    setPending(null);
    if (!viewerOpen()) release(fx.current, covers(scroller()), pending);
  }, [pending, safe, hideExplicit, active, reduced, fx, viewerOpen, release, scroller]);

  return { hideExplicit, arriving, fxHost };
}
