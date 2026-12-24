import { invoke } from "./ipc/invoke";
import { CommandFailure } from "./ipc/commandError";

/** 每次界面加载最多记这么多条，出错循环时不挤掉别的日志。 */
const LIMIT = 100;
const MAX_RENDER_ERROR_LEN = 240;

let errorCount = 0;
/** 记过的渲染错误。重试、换页会让同一个错误反复出现，只记第一次。 */
const renderErrors = new Set<string>();

/** 没接住的错误与渲染错误共用一个上限。 */
function sendError(message: string): void {
  if (++errorCount > LIMIT) return;
  // 忽略失败：写日志本身失败时没有别处可记。
  void invoke("log_frontend", { level: "error", message }).catch(() => {});
}

function describe(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** 去掉换行、调用栈路径与网址，压成单行短文后再交给后端脱敏。 */
function sanitizeRenderMessage(reason: unknown): string {
  const raw = reason instanceof CommandFailure ? reason.code : describe(reason);
  const firstLine = raw.split(/\r?\n/, 1)[0] ?? "";
  const scrubbed = firstLine
    .replace(/\b(?:https?|file|tauri):\/\/\S+/gi, "[url]")
    .replace(/\b[A-Za-z]:[\\/][^\s)'"`]+/g, "[path]")
    .replace(/(?:^|[\s(])\/(?:[^\s/:)'"`]+\/)+[^\s)'"`]*/g, (match) => {
      const prefix = match.startsWith("/") ? "" : match[0];
      return `${prefix}[path]`;
    })
    .replace(/\s+/g, " ")
    .trim();
  if (!scrubbed) return "unknown error";
  return scrubbed.length > MAX_RENDER_ERROR_LEN ? `${scrubbed.slice(0, MAX_RENDER_ERROR_LEN)}...` : scrubbed;
}

/** 错误边界接住的渲染错误：记区域名与脱敏后的单行说明，同一区域的同一个错误只记一次。 */
export function logRenderError(surface: string, error: unknown): void {
  const message = `render:${surface}: ${sanitizeRenderMessage(error)}`;
  if (renderErrors.has(message)) return;
  renderErrors.add(message);
  sendError(message);
}

/** 测试用：回到页面刚加载时。 */
export function resetErrorLogForTest(): void {
  errorCount = 0;
  renderErrors.clear();
}

/**
 * 界面无从提示、但排查要用的失败（#529）：记一条警告进运行日志。命令失败只记错误代码，
 * 其他错误记原文（同样由后端脱敏）。
 */
export function logFailure(what: string, reason: unknown): void {
  const detail = reason instanceof CommandFailure ? reason.code : describe(reason);
  // 忽略失败：写日志本身失败时没有别处可记。
  void invoke("log_frontend", { level: "warn", message: `${what}: ${detail}` }).catch(() => {});
}

/**
 * 把界面里没有接住的错误与被拒绝的 Promise 记进运行日志（#219）。文字由后端脱敏后才写入，
 * 不带调用栈（栈里的位置会被当成路径去掉）。返回撤销函数。
 */
export function recordUncaughtErrors(target: Window): () => void {
  const onError = (event: ErrorEvent) => sendError(event.message || describe(event.error));
  const onRejection = (event: PromiseRejectionEvent) =>
    sendError(`Unhandled promise rejection: ${describe(event.reason)}`);
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}
