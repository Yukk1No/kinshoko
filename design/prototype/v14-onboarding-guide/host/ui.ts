// 桌面上一时的状态（开着哪个菜单、正在选文件、正在截图），刷新就没有了；要留下的都在 world/store.ts。
import { useSyncExternalStore } from "react";
import type { PinMenuOpen } from "../../../../src/bindings/PinMenuOpen";
import { type DiskFile, now, type Pin } from "../world/store";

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
  toast: "stay" | "quit" | null;
  front: "app" | "paint";
  paint: "open" | "minimized";
  notes: Record<string, string>;
  focusPin: string | null;
  /** 主窗口的界面已经画出来了。 */
  appReady: boolean;
  /** 每开一次主窗口换一个 iframe。 */
  session: number;
  files: DiskFile[];
  /** 第一次打开时选了“已经有图库”，露出正式的欢迎页。 */
  welcome: boolean;
  /** 先让开的钉图（编号用逗号隔开）：它们挡住了正要看的弹出窗口或红笔圈着的地方。 */
  aside: string;
  /** 刚提到最前的钉图，闪一下让人看见是哪张。 */
  flash: string | null;
  /** 刚关掉的钉图，还能放回原处。 */
  closedPin: Pin | null;
};
export let ui: Ui = {
  picker: null, capture: null, menu: null, tray: false, trayMenu: false, start: false, toast: null, front: "app", paint: "open",
  notes: {}, focusPin: null, appReady: false, session: 0, files: [], welcome: false, aside: "", flash: null, closedPin: null,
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
/** 教程条的尺寸：和图库窗口最窄时一样宽，换窗口大小不用换排法。 */
export const BAR = {
  w: 640,
  /** 屏幕很矮时只留一行话，少挡图库。 */
  get h() {
    return innerHeight < 640 ? 62 : 108;
  },
  gap: 10,
};
/** 教程条在不在，由 guide/flow.ts 告诉；在的时候窗口给它留出地方。 */
let barOn = () => false;
export const onBar = (read: () => boolean) => {
  barOn = read;
};
export const barShown = () => barOn();
/** 主窗口默认 1280 × 800（与正式程序相同），屏幕放不下时按屏幕缩小，给右边的画布留一条，给下面的教程条留一行。 */
export function frameOf() {
  const { frame, maximized } = now();
  const w = innerWidth;
  const h = innerHeight - TASKBAR;
  const foot = BAR.h + BAR.gap * 2;
  if (maximized) return { x: 0, y: 0, w, h: barOn() ? h - foot : h };
  const fit = {
    w: Math.max(640, Math.min(1280, Math.round(w * 0.785))),
    h: Math.max(480, Math.min(800, h - foot - 12)),
  };
  const base = frame ?? { x: Math.max(0, Math.min(40, Math.round(w * 0.025))), y: Math.max(0, Math.round((h - foot - fit.h) / 2) + 6), ...fit };
  // 换了更小的屏幕也要够得着标题栏。
  const size = { w: Math.min(base.w, Math.max(640, w)), h: Math.min(base.h, Math.max(480, barOn() ? h - foot - Math.max(0, Math.min(base.y, 40)) : h)) };
  return { ...size, x: Math.min(Math.max(base.x, 80 - size.w), w - 80), y: Math.min(Math.max(base.y, 0), Math.max(0, h - 40)) };
}
/** 教程条贴在图库窗口下面；窗口拖得太低时停在任务栏上面。 */
export function barBox() {
  const frame = frameOf();
  const w = Math.min(BAR.w, innerWidth - 16);
  const x = now().maximized ? (innerWidth - w) / 2 : Math.min(Math.max(frame.x, 8), innerWidth - w - 8);
  return { x, y: Math.min(frame.y + frame.h + BAR.gap, innerHeight - TASKBAR - BAR.h - 8), w, h: BAR.h };
}
