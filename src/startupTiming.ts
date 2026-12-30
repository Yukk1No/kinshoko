import { invoke } from "./ipc/invoke";
import { FIRST_SCREEN, startupThumbnailShown } from "./startupGate";

/** 首屏的几个时刻（#313），与后端 `StartupStep` 一一对应。 */
export type StartupStep = "scriptStarted" | "libraryOpened" | "wallFirstPage" | "firstThumbnail" | "twentyThumbnails";

const marked = new Set<StartupStep>();
let thumbnails = 0;

/**
 * 记下首屏的一个时刻进运行日志：从窗口开始加载页面算起的毫秒数。每个时刻每次加载只记第一次。
 */
export function markStartup(step: StartupStep): void {
  if (marked.has(step)) return;
  marked.add(step);
  // 忽略失败：只是运行日志里少记一个时刻。
  void invoke("log_timing", { step, ms: Math.round(performance.now()) }).catch(() => {});
}

/** 图片墙一张缩略图加载完：第 1 张和第 20 张记进运行日志；启动加载页按它放行（#338）。 */
export function markThumbnailShown(): void {
  startupThumbnailShown();
  if (thumbnails >= FIRST_SCREEN) return;
  thumbnails += 1;
  if (thumbnails === 1) markStartup("firstThumbnail");
  if (thumbnails === FIRST_SCREEN) markStartup("twentyThumbnails");
}

/** 图片墙一张缩略图加载失败：推进启动加载页结算，避免坏图拖满超时（#338）。 */
export { startupThumbnailFailed as markThumbnailFailed } from "./startupGate";
