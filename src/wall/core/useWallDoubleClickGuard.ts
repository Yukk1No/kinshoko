import { useEffect } from "react";
import type { MutableRefObject } from "react";
import { doubleClickSettings, isSecondPress, loadDoubleClickSettings, type Press } from "./doubleClick";

type DoubleClickState = {
  pendingClick: (Press & { id: string; opened: boolean }) | null;
  lastPress: Press | null;
};

// Window-capture double-click guard (#179): opens the first-clicked item even if reflow shifted the pointer target.
export function useWallDoubleClickGuard({
  enabled,
  interactionRef,
  openByIdRef,
}: {
  enabled: boolean;
  interactionRef: MutableRefObject<DoubleClickState>;
  openByIdRef: MutableRefObject<(id: string) => void>;
}) {
  useEffect(() => {
    if (!enabled) return;
    void loadDoubleClickSettings();
    const state = interactionRef.current;
    let swallowing = false;
    let release = 0;
    const down = (e: PointerEvent) => {
      const press: Press = { at: performance.now(), x: e.clientX, y: e.clientY };
      const first = state.pendingClick;
      state.pendingClick = null;
      swallowing = false;
      state.lastPress = press;
      if (!first || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      if (!isSecondPress(first, press, doubleClickSettings(), window.devicePixelRatio)) return;
      state.lastPress = null;
      e.preventDefault();
      e.stopImmediatePropagation();
      swallowing = true;
      clearTimeout(release);
      release = window.setTimeout(() => {
        swallowing = false;
      }, 5000);
      if (!first.opened) openByIdRef.current(first.id);
    };
    const swallow = (e: Event) => {
      if (!swallowing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "click") {
        clearTimeout(release);
        release = window.setTimeout(() => {
          swallowing = false;
        }, 0);
      }
    };
    const types = ["mousedown", "pointerup", "mouseup", "click", "dblclick"] as const;
    window.addEventListener("pointerdown", down, true);
    for (const type of types) window.addEventListener(type, swallow, true);
    return () => {
      clearTimeout(release);
      window.removeEventListener("pointerdown", down, true);
      for (const type of types) window.removeEventListener(type, swallow, true);
    };
  }, [enabled, interactionRef, openByIdRef]);
}
