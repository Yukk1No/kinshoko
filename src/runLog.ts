import { invoke } from "./ipc/invoke";
import { CommandFailure } from "./ipc/commandError";

/** 每次界面加载最多记这么多条，出错循环时不挤掉别的日志。 */
const LIMIT = 100;
const MAX_DETAIL = 240;

let errorCount = 0;
/** 记过的渲染错误。重试、换页会让同一个错误反复出现，只记第一次。 */
const renderErrors = new Set<string>();

/** 没接住的错误与渲染错误共用一个上限。 */
function sendError(message: string): void {
  if (++errorCount > LIMIT) return;
  // 忽略失败：写日志本身失败时没有别处可记。
  void invoke("log_frontend", { level: "error", message }).catch(() => {});
}

/**
 * 像路径、网址或文件名：分隔符、盘符，或扩展名。五个字母以内的扩展名按样子认，更长或数字开头的列出画师常用的。
 * 与后端 `scrub` 认的样子相同，宁可多认。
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

/** 写进日志的说明：命令失败只记错误代码，其他取原文第一行。写入前后端还会再脱敏一次。 */
function describe(reason: unknown, text = reason instanceof Error ? reason.message : String(reason)): string {
  if (reason instanceof CommandFailure) return reason.code;
  const line = text.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, " ");
  const safe = withoutPaths(line, reason) || "unknown error";
  return safe.length > MAX_DETAIL ? `${safe.slice(0, MAX_DETAIL)}...` : safe;
}

/** 错误边界接住的渲染错误：记区域名与脱敏后的单行说明，同一区域的同一个错误只记一次。 */
export function logRenderError(surface: string, error: unknown): void {
  const message = `render:${surface}: ${describe(error)}`;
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
 * 界面无从提示、但排查要用的失败（#529）：记一条警告进运行日志。
 */
export function logFailure(what: string, reason: unknown): void {
  // 忽略失败：写日志本身失败时没有别处可记。
  void invoke("log_frontend", { level: "warn", message: `${what}: ${describe(reason)}` }).catch(() => {});
}

/**
 * 把界面里没有接住的错误与被拒绝的 Promise 记进运行日志（#219）。文字由后端脱敏后才写入，
 * 不带调用栈（栈里的位置会被当成路径去掉）。返回撤销函数。
 */
export function recordUncaughtErrors(target: Window): () => void {
  const onError = (event: ErrorEvent) => sendError(describe(event.error, event.message || undefined));
  const onRejection = (event: PromiseRejectionEvent) =>
    sendError(`Unhandled promise rejection: ${describe(event.reason)}`);
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}
