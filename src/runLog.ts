import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { invoke } from "./ipc/invoke";
import { CommandFailure } from "./ipc/commandError";

/** 每次界面加载最多记这么多条，出错循环时不挤掉别的日志。 */
const LIMIT = 100;
const MAX_DETAIL = 240;

let errorCount = 0;
/** 每个渲染区域只记一次，未知区域共用一条。 */
const renderErrors = new Set<string>();

/** 没接住的错误与渲染错误共用一个上限。 */
function takeErrorSlot(): boolean {
  return ++errorCount <= LIMIT;
}

function sendError(message: string): void {
  if (!takeErrorSlot()) return;
  // 忽略失败：写日志本身失败时没有别处可记。
  void invoke("log_frontend", { level: "error", message }).catch(() => {});
}

/**
 * 像路径、网址或文件名：分隔符、盘符，或扩展名。五个字母以内的扩展名按样子认，更长或数字开头的列出画师常用的。
 * 仅用于旧 IPC 消息，后端不依赖此规则决定能否落盘。
 */
const PATH_LIKE =
  /[\\/]|(?<![a-z0-9])[a-z]:(?=\S)|\S\.(?:[a-z][a-z0-9]{0,4}|3fr|7z|afdesign|afphoto|afpub|eaglepack|library|procreate)(?![a-z0-9])/i;

/**
 * 原文里带路径或文件名时整句不记，只留错误类型：名字里可能有空格，从哪个字开始、到哪个字为止都认不准，
 * 只挖掉一段会剩下半截文件名。React 打包后的错误只有编号和网址，留下编号。
 */
function withoutPaths(text: string, reason: unknown): string {
  if (!PATH_LIKE.test(text)) return text;
  const react = /^(?:Uncaught Error: )?(Minified React error #\d+)/.exec(text);
  return react?.[1] ?? `${reason instanceof Error ? reason.name : typeof reason} [redacted]`;
}

/** 兼容警告的 IPC 消息。落盘由后端只提取固定事件和错误代码。 */
function describe(reason: unknown, text = reason instanceof Error ? reason.message : String(reason)): string {
  if (reason instanceof CommandFailure) return reason.code;
  const line = text.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, " ");
  const safe = withoutPaths(line, reason) || "unknown error";
  return safe.length > MAX_DETAIL ? `${safe.slice(0, MAX_DETAIL)}...` : safe;
}

const renderSurfaces = [
  "window:main",
  "window:capture",
  "window:desktop-menu",
  "window:fidelity-gate",
  "desktop-menu",
  "library-workspace",
  "library-viewer",
  "subscriptions",
  "empty-workspace",
  "create-library-dialog",
  "settings-dialog",
  "legacy-name-wizard",
] as const;
export type RenderSurface = (typeof renderSurfaces)[number];

/** 只传固定事件和已知区域。运行时也核对，未知值不进入消息或去重键。 */
export function logRenderError(surface: RenderSurface): void {
  const message = renderSurfaces.includes(surface) ? `render:${surface}` : "render";
  if (renderErrors.has(message) || !takeErrorSlot()) return;
  renderErrors.add(message);
  try {
    // 忽略失败：直接调用日志命令，避免拒绝时转为 CommandFailure 又上报诊断。
    void tauriInvoke("log_frontend", { level: "error", message }).catch(() => {});
  } catch {
    // 忽略失败：日志传输同步抛错也不能阻断界面恢复。
  }
}

/** 测试用：回到页面刚加载时。 */
export function resetErrorLogForTest(): void {
  errorCount = 0;
  renderErrors.clear();
}

/**
 * 界面无从提示、但排查要用的失败（#529）：记一条警告进运行日志。
 */
export function logFailure(what: string, reason: unknown): void {
  // 忽略失败：写日志本身失败时没有别处可记。
  void invoke("log_frontend", { level: "warn", message: `${what}: ${describe(reason)}` }).catch(() => {});
}

/** 未捕获错误和 Promise 拒绝只传事件，不读取错误对象、消息或调用栈。 */
export function recordUncaughtErrors(target: Window): () => void {
  const onError = () => sendError("uncaught");
  const onRejection = () => sendError("rejection");
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}
