import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { reportInPageShortcut } from "../ipc";
import { logFailure } from "../runLog";

type InPageShortcutRequest = {
  request: string;
  key: string;
};

/**
 * Dispatches a global shortcut that collides with an in-page shortcut (such as F1 in the focused
 * viewer or on a focused wall card) onto the currently focused element and returns whether an
 * in-page handler consumed it via `preventDefault()`.
 */
export function dispatchInPageShortcut(key: string): boolean {
  const target = document.activeElement;
  if (!(target instanceof Element)) return false;
  const event = new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * Listens for native in-page shortcut probes addressed to the main window and reports back
 * whether the focused view handled the key.
 */
export function useInPageShortcuts(): void {
  useEffect(() => {
    const controller = new AbortController();
    let unlisten: UnlistenFn | null = null;
    void listen<InPageShortcutRequest>("in-page-shortcut-request", ({ payload }) => {
      const handled = dispatchInPageShortcut(payload.key);
      void reportInPageShortcut(payload.request, handled).catch(() => {
        // 忽略失败：上报失败时后端等满超时后自动回退到全局快捷键。
      });
    })
      .then((off) => {
        if (!controller.signal.aborted) unlisten = off;
        else off();
      })
      .catch((error) => logFailure("listen in-page-shortcut-request", error));
    return () => {
      controller.abort();
      unlisten?.();
    };
  }, []);
}
