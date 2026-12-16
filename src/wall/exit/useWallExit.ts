// 将删除离场控制器挂载到 `.wall-host` 内的 `.wall-exit-layer`，并响应镜头、安全模式、查看器、减弱动效与卸载中止。
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { useReducedMotion } from "../../ui/reducedMotion";
import type { WallHandle, WallRemoval } from "../wallShared";
import { createExitFx } from "./exitFx";
import type { ExitFxController, ExitTriggerHint } from "./types";

export function useWallExit({
  host,
  wall,
  lensKey,
  safe,
  viewerOpen,
  hidden,
}: {
  host: HTMLElement | null;
  wall: RefObject<WallHandle | null>;
  /** 范围、搜索条件、叠放开关或主分区变化时拼接的视角键。 */
  lensKey: string;
  safe: boolean;
  viewerOpen: boolean;
  hidden: boolean;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ExitFxController | null>(null);
  const triggerHintRef = useRef<ExitTriggerHint | null>(null);
  const reduced = useReducedMotion();
  const viewerOpenRef = useRef(viewerOpen);
  viewerOpenRef.current = viewerOpen;

  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer || !host) return;
    const fx = createExitFx(layer, host);
    controllerRef.current = fx;
    return () => {
      controllerRef.current = null;
      fx.dispose();
    };
  }, [host]);

  // 范围/镜头切换、安全模式切换、查看器打开、页面隐藏或系统开启减弱动效时立即中止并清空。
  const prevLens = useRef(lensKey);
  const prevSafe = useRef(safe);
  useLayoutEffect(() => {
    const lensChanged = prevLens.current !== lensKey;
    const safeChanged = prevSafe.current !== safe;
    prevLens.current = lensKey;
    prevSafe.current = safe;
    if (lensChanged || safeChanged || viewerOpen || hidden || reduced) {
      controllerRef.current?.cancelAll();
    }
  }, [lensKey, safe, viewerOpen, hidden, reduced]);

  // 额外清理非预期残留（确保视图隐藏或切换后零残影）。
  useEffect(() => {
    if (!host) return;
    const onPointerDown = (e: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      triggerHintRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    host.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    return () => host.removeEventListener("pointerdown", onPointerDown, { capture: true });
  }, [host]);

  const setTriggerHint = useCallback((hint: ExitTriggerHint | null) => {
    triggerHintRef.current = hint;
  }, []);

  const onRemoving = useCallback(
    ({ ids, intent }: WallRemoval) => {
      const fx = controllerRef.current;
      const handle = wall.current;
      if (!fx || !handle) return;
      const hint = triggerHintRef.current;
      triggerHintRef.current = null;
      fx.play({
        ids,
        intent,
        scroller: handle.scroller(),
        viewerOpen: viewerOpenRef.current,
        trigger: hint,
        scheduleReflow: (timing) => handle.scheduleReflow(timing),
      });
    },
    [wall],
  );

  const cancel = useCallback((ids: readonly string[]) => {
    controllerRef.current?.cancel(ids);
  }, []);

  const cancelAll = useCallback(() => {
    controllerRef.current?.cancelAll();
  }, []);

  return {
    layerRef,
    setTriggerHint,
    onRemoving,
    cancel,
    cancelAll,
  };
}
