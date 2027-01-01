// 每个窗口页面（主窗口、截图、钉图菜单）都是一个 iframe。页面里跑真实组件，命令交给外层桌面回答。
import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type { HostBridge, WindowKind } from "../world/bridge";

declare global {
  interface Window {
    __guideHost?: HostBridge;
    __KINSHOKO_FILE_DROP__?: (files: FileList, request: string) => void;
  }
}

const host = window.parent.__guideHost!;
type Internals = { __TAURI_INTERNALS__: { convertFileSrc: (path: string, protocol?: string) => string } };

export function connectWindow(kind: WindowKind) {
  document.documentElement.dataset.theme = host.theme();
  mockWindows(kind === "window" ? "main" : kind);
  mockIPC(async (command, args) => host.invoke(kind, command, args, window), { shouldMockEvents: true });
  (window as unknown as Internals).__TAURI_INTERNALS__.convertFileSrc = (_path, protocol) => `/__${protocol ?? "thumb"}/`;
  host.attach(kind, {
    window,
    emit: (event, payload) => void emit(event, payload).catch(() => {}),
  });
  // F1 是全局快捷键：焦点在哪个窗口都归外层处理，也不弹浏览器帮助。
  window.addEventListener("keydown", (event) => host.globalKey(event), { capture: true });
  return host;
}
