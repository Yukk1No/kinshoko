import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useReducedMotion } from "../../ui/reducedMotion";
import type { WallHandle, WallRemoval } from "../wallShared";
import { createExitFx } from "./exitFx";
import type { ExitFxController, ExitTriggerHint } from "./types";

type View = { lensKey: string; safe: boolean; viewerOpen: boolean; hidden: boolean };
type Options = View & { host: HTMLElement | null; wall: RefObject<WallHandle | null> };

export function useWallExit({ host, wall, lensKey, safe, viewerOpen, hidden }: Options) {
  const layerRef = useRef<HTMLDivElement>(null);
  const controller = useRef<ExitFxController | null>(null);
  const hint = useRef<ExitTriggerHint | null>(null);
  const reduced = useReducedMotion();
  const blocked = useRef(false);
  blocked.current = viewerOpen || hidden || reduced;
  useLayoutEffect(() => {
    if (!host || !layerRef.current) return;
    const fx = createExitFx(layerRef.current, host);
    controller.current = fx;
    hint.current = null;
    const point = (e: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      hint.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    host.addEventListener("pointerdown", point, { capture: true, passive: true });
    return () => {
      host.removeEventListener("pointerdown", point, true);
      controller.current = null;
      fx.dispose();
    };
  }, [host]);

  const scope = `${safe}/${lensKey}`;
  const last = useRef(scope);
  useLayoutEffect(() => {
    if (blocked.current || last.current !== scope) controller.current?.cancelAll();
    last.current = scope;
  });
  return useMemo(() => {
    const cancel = (ids: readonly string[]) => controller.current?.cancel(ids);
    const cancelAll = () => controller.current?.cancelAll();
    function onRemoving(removal: WallRemoval) {
      const handle = wall.current;
      const trigger = hint.current;
      hint.current = null;
      if (!handle || blocked.current) return;
      const { scroller, scheduleReflow } = handle;
      controller.current?.play({ ...removal, scroller: scroller(), trigger, scheduleReflow });
    }
    return { layerRef, cancel, cancelAll, onRemoving };
  }, [wall]);
}
