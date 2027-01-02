// 桌面上一时的状态（开着哪个菜单、正在选文件、正在截图），刷新就没有了；要留下的都在 world/store.ts。
import { useSyncExternalStore } from "react";
import type { PinMenuOpen } from "../../../src/bindings/PinMenuOpen";
import { type DiskFile, now } from "../world/store";

export type Picker = { mode: "files" | "folder"; done: (paths: string[] | null) => void };
export type Capturing = { token: string; frozen: Promise<HTMLCanvasElement> };
export type Ui = {
  picker: Picker | null;
  capture: Capturing | null;
  menu: PinMenuOpen | null;
  /** 右下角 ^ 里的图标。 */
  tray: boolean;
  trayMenu: boolean;
  start: boolean;
  /** 桌面小提示开着。 */
  hint: boolean;
  front: "app" | "paint";
  paint: "open" | "minimized";
  notes: Record<string, string>;
  focusPin: string | null;
  /** 主窗口的界面已经画出来了。 */
  appReady: boolean;
  /** 每开一次主窗口换一个 iframe。 */
  session: number;
  files: DiskFile[];
  /** 刚提到最前的钉图，闪一下让人看见是哪张。 */
  flash: string | null;
};
export let ui: Ui = {
  picker: null, capture: null, menu: null, tray: false, trayMenu: false, start: false, hint: false, front: "app", paint: "open",
  notes: {}, focusPin: null, appReady: false, session: 0, files: [], flash: null,
};
const listeners = new Set<() => void>();
export function setUi(next: Partial<Ui>) {
  ui = { ...ui, ...next };
  for (const listener of [...listeners]) listener();
}
export const onUi = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useUi = () => useSyncExternalStore(onUi, () => ui);

/** 指针在屏幕上的位置；在主窗口 iframe 里时由它转告。 */
export const pointer = { x: innerWidth / 2, y: innerHeight / 2 };
addEventListener("pointermove", (event) => Object.assign(pointer, { x: event.clientX, y: event.clientY }), { capture: true });

export const TASKBAR = 48;
/** 桌面小提示：右下角，^ 弹出来的那一格的左边，不挡图标。 */
export function hintBox() {
  const w = 360;
  const h = 84;
  return { x: innerWidth - w - 200, y: innerHeight - TASKBAR - h - 12, w, h };
}
/** 主窗口默认 1280 × 800（与正式程序相同），屏幕放不下时按屏幕缩小，给右边的画布留一条。 */
export function frameOf() {
  const { frame, maximized } = now();
  const w = innerWidth;
  const h = innerHeight - TASKBAR;
  if (maximized) return { x: 0, y: 0, w, h };
  const fit = {
    w: Math.max(640, Math.min(1280, Math.round(w * 0.785))),
    h: Math.max(480, Math.min(800, h - 40)),
  };
  const base = frame ?? { x: Math.max(0, Math.min(40, Math.round(w * 0.025))), y: Math.max(0, Math.round((h - fit.h) / 2)), ...fit };
  // 换了更小的屏幕也要够得着标题栏。
  const size = { w: Math.min(base.w, Math.max(640, w)), h: Math.min(base.h, Math.max(480, h)) };
  return { ...size, x: Math.min(Math.max(base.x, 80 - size.w), w - 80), y: Math.min(Math.max(base.y, 0), Math.max(0, h - 40)) };
}
