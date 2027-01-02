// 调用 Tauri 命令。命令失败时，后端的错误代码换成带说明的 `CommandFailure`（#355）。
import { invoke as tauriInvoke, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import { commandFailure } from "./commandError";

export async function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  try {
    return await tauriInvoke<T>(cmd, args, options);
  } catch (reason) {
    throw commandFailure(reason);
  }
}

const renderSurfaces = [
  "window:main",
  "window:capture",
  "window:desktop-menu",
  "window:guide",
  "window:fidelity-gate",
  "desktop-menu",
  "library-workspace",
  "library-viewer",
  "subscriptions",
  "empty-workspace",
  "create-library-dialog",
  "settings-dialog",
  "legacy-name-wizard",
  "guide",
] as const;
export type RenderSurface = (typeof renderSurfaces)[number];

/** 仅传固定的渲染事件。绕开命令错误转换，避免写日志失败时再上报诊断。 */
export async function sendRenderError(surface: RenderSurface): Promise<void> {
  const message: "render" | `render:${RenderSurface}` = renderSurfaces.includes(surface)
    ? `render:${surface}`
    : "render";
  try {
    await tauriInvoke<null>("log_frontend", { level: "error", message });
  } catch {
    // 忽略失败：日志传输同步抛错或异步拒绝都不能阻断界面恢复。
  }
}
