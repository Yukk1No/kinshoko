import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useEffect, useEffectEvent } from "react";
import { reportInPageShortcut } from "../ipc";
import { logFailure } from "../runLog";

type InPageShortcutRequest = {
  request: string;
  key: string;
};

type InPageShortcutHandler = {
  key: string;
  canHandle: () => boolean;
  run: () => void;
};

const handlers = new Set<InPageShortcutHandler>();

/**
 * Registers an in-page shortcut handler that can claim a colliding global shortcut (such as F1 in
 * the focused library viewer) before the native shell falls back to desktop capture.
 */
export function useInPageShortcut(key: string, canHandle: () => boolean, run: () => void): void {
  const check = useEffectEvent(canHandle);
  const execute = useEffectEvent(run);
  useEffect(() => {
    const entry: InPageShortcutHandler = { key, canHandle: check, run: execute };
    handlers.add(entry);
    return () => {
      handlers.delete(entry);
    };
  }, [key]);
}

/**
 * Listens for native in-page shortcut probes addressed to the main window.
 * Claims the request token on native first and runs the in-page action only if native accepted
 * the claim before its fallback timeout, preventing a late probe from triggering both actions.
 */
export function useInPageShortcuts(): void {
  useEffect(() => {
    const controller = new AbortController();
    let unlisten: UnlistenFn | null = null;
    void listen<InPageShortcutRequest>("in-page-shortcut-request", async ({ payload }) => {
      const match = [...handlers].find((handler) => handler.key === payload.key && handler.canHandle());
      if (!match) {
        void reportInPageShortcut(payload.request, false).catch(() => {
          // 忽略失败：上报失败时后端等满超时后自动回退到全局快捷键。
        });
        return;
      }
      const accepted = await reportInPageShortcut(payload.request, true).catch(() => {
        // 忽略失败：上报失败时后端已回退，不再触发页内动作。
        return false;
      });
      if (accepted && handlers.has(match) && match.canHandle()) {
        match.run();
      }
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
