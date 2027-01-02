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
  mockWindows(kind === "window" ? "main" : kind === "strip" ? "guide" : kind);
  mockIPC(async (command, args) => host.invoke(kind, command, args, window), { shouldMockEvents: true });
  // 页面里的 emit 默认只在本页转；教程条和主窗口要互相听见，所以 guide-* 交给外层分给各页。
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const inner = internals.invoke.bind(internals);
  let delivering = false;
  internals.invoke = (command, args, options) => {
    const sent = args as { event: string; payload: unknown };
    if (command === "plugin:event|emit" && !delivering && sent.event.startsWith("guide-")) {
      host.relay(sent.event, sent.payload);
      return Promise.resolve(null);
    }
    // 图片的名字在请求头里，替身后端也要看得到。
    if (command === "plugin:desktop|stage_dropped_image") {
      const name = decodeURIComponent((options as { headers: Record<string, string> }).headers["x-file-name"]);
      return host.invoke(kind, command, { bytes: (args as Uint8Array).slice().buffer, name }, window);
    }
    // 只放行这一次：收到消息的一方当场回话时，那一句还要交给外层。
    delivering = false;
    return inner(command, args, options);
  };
  (window as unknown as Internals).__TAURI_INTERNALS__.convertFileSrc = (_path, protocol) => `/__${protocol ?? "thumb"}/`;
  host.attach(kind, {
    window,
    emit: (event, payload) => {
      delivering = true;
      void emit(event, payload).catch(() => {});
      delivering = false;
    },
  });
  // F1 是全局快捷键：焦点在哪个窗口都归外层处理，也不弹浏览器帮助。
  window.addEventListener("keydown", (event) => host.globalKey(event), { capture: true });
  return host;
}
