import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useReducedMotion } from "../../ui/reducedMotion";
import type { WallHandle, WallRemoval } from "../wallShared";
import { createExitFx } from "./exitFx";
import type { ExitFxController } from "./types";

type View = { lensKey: string; safe: boolean; viewerOpen: boolean; hidden: boolean };
type Options = View & { host: HTMLElement | null; wall: RefObject<WallHandle | null> };

export function useWallExit({ host, wall, lensKey, safe, viewerOpen, hidden }: Options) {
  const layerRef = useRef<HTMLDivElement>(null);
  const controller = useRef<ExitFxController | null>(null);
  const reduced = useReducedMotion();
  const blocked = useRef(false);
  blocked.current = viewerOpen || hidden || reduced;
  useLayoutEffect(() => {
    if (!host || !layerRef.current) return;
    const fx = createExitFx(layerRef.current, host);
    controller.current = fx;
    return () => {
      controller.current = null;
      fx.dispose();
    };
  }, [host]);

  // Cancel synchronously on scope changes without recreating the GL context.
  // biome-ignore lint/correctness/useExhaustiveDependencies: changes invalidate all active ghosts
  useLayoutEffect(() => controller.current?.cancelAll(), [safe, lensKey, viewerOpen, hidden, reduced]);
  return useMemo(() => {
    const cancel = (ids: readonly string[]) => controller.current?.cancel(ids);
    const cancelAll = () => controller.current?.cancelAll();
    function onRemoving(removal: WallRemoval) {
      const handle = wall.current;
      if (!handle || blocked.current) return;
      const { scroller, scheduleReflow } = handle;
      controller.current?.play({ ...removal, scroller: scroller(), scheduleReflow });
    }
    return { layerRef, cancel, cancelAll, onRemoving };
  }, [wall]);
}
