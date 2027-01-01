// 全程一个镜头：同一台电脑的桌面，先凑近画布，再一步步往后退，最后又回到画布。
// 桌面按自己的尺寸排好（W × H），这里只算每一步放多大、移到哪、露出哪一块。
import { useLayoutEffect, useState } from "react";
import type { Step } from "./state";

export const HEAD = 56;
export const PANEL = 488;
const TASKBAR = 40;
/** “常驻”那一步，显示器下面放大镜占的高度。 */
const LENS = 190;
const TALK = 92;
const EDGE = 12;
/** 窄到左右放不下两块时，只留左边的话。 */
export const NARROW = 940;

export function useViewport() {
  const read = () => ({ vw: innerWidth, vh: innerHeight });
  const [size, setSize] = useState(read);
  useLayoutEffect(() => {
    const update = () => setSize(read());
    addEventListener("resize", update);
    return () => removeEventListener("resize", update);
  }, []);
  return size;
}
export type Viewport = ReturnType<typeof useViewport>;

/** 桌面上各样东西的位置，桌面自己的坐标。 */
export function layout({ vw, vh }: Viewport, full = false) {
  const W = full ? Math.max(1120, vw) : Math.max(1120, vw - EDGE * 2);
  const H = full ? Math.max(700, vh) : Math.max(600, vh - HEAD - TALK - EDGE);
  const side = Math.min(H - TASKBAR - 32 - 40, W * 0.46);
  const canvas = { x: 44 + 24, y: 32 + 20, side };
  const pinX = canvas.x + side + 20;
  const pinW = Math.min(W - 196 - 16 - pinX, side * 0.66);
  const library = { x: W - 640 - 18, y: Math.max(28, (H - TASKBAR - 484) / 2), w: 640, h: 484 };
  const web = { w: 560, h: 318, x: W - 560 - 22, y: H - TASKBAR - 318 - 10 };
  return { W, H, canvas, library, web, pin: { x: pinX, y: 46, w: pinW }, taskbar: TASKBAR };
}
export type Layout = ReturnType<typeof layout>;

export type Camera = { k: number; x: number; y: number; clip: string };

/** 窄窗口里放不下整张桌面，只凑近这一块。 */
export type Focus = "library" | "web" | "canvas";

export function camera(step: Step, view: Viewport, desk: Layout, focus: Focus = "library"): Camera {
  const { vw, vh } = view;
  const { W, H, canvas, library } = desk;
  const narrow = vw < NARROW;
  const clip = (top: number, right: number, bottom: number, left: number, round: number) =>
    `inset(${top}px ${right}px ${bottom}px ${left}px round ${round}px)`;
  if (step === "open" || step === "done" || step === "index" || step === "app") {
    // 凑近：画铺满右边，脸和猫落在黄金分割附近，左边留给字。
    const shown = Math.max(vh * 1.3, vw * (narrow ? 0.9 : 0.79));
    const k = shown / canvas.side;
    const left = vw - shown + shown * (narrow ? 0.4 : step === "index" ? 0.24 : 0.12);
    const top = -shown * (step === "open" ? 0.075 : 0.075);
    return { k, x: left - canvas.x * k, y: top - canvas.y * k, clip: clip(0, 0, 0, 0, 0) };
  }
  if (step === "place" || step === "gather") {
    const left = PANEL + 16;
    const k = (vh - HEAD - 8 - 20) / H;
    const x = step === "place" ? left : Math.min(left, vw - 20 - (library.x + library.w) * k);
    return { k, x, y: HEAD + 8, clip: clip(HEAD + 8, 0, 20, left, 14).replace("round 14px", "round 14px 0 0 14px") };
  }
  if (step === "stay") {
    const left = PANEL + 24;
    const room = vw - left - 32;
    const k = Math.min(room / W, (vh - HEAD - LENS - 44) / H);
    const x = left + (room - W * k) / 2;
    const y = HEAD + Math.max(20, (vh - HEAD - H * k - LENS) / 2 - 16);
    return { k, x, y, clip: clip(y, vw - x - W * k, vh - y - H * k, x, 12) };
  }
  if (step === "close") {
    const k = Math.max(vw / W, vh / H);
    return { k, x: vw - W * k, y: vh - H * k, clip: clip(0, 0, 0, 0, 0) };
  }
  if (narrow) {
    const top = HEAD + TALK;
    const room = { w: vw, h: vh - top };
    const box =
      focus === "library"
        ? { ...library, x: library.x - 8, y: library.y - 8, w: library.w + 16, h: library.h + 16 }
        : focus === "web"
          ? { x: desk.pin.x - 8, y: 36, w: W - desk.pin.x + 8, h: H - 36 }
          : { x: canvas.x - 12, y: canvas.y - 12, w: desk.pin.x + desk.pin.w - canvas.x + 24, h: canvas.side + 24 };
    const k = Math.min(room.w / box.w, room.h / box.h);
    const x = Math.min(0, Math.max(vw - W * k, (vw - box.w * k) / 2 - box.x * k));
    return { k, x, y: top + (room.h - box.h * k) / 2 - box.y * k, clip: clip(top, 0, 0, 0, 0) };
  }
  const k = Math.min((vw - EDGE * 2) / W, (vh - HEAD - TALK - EDGE) / H);
  const x = (vw - W * k) / 2;
  const y = HEAD + TALK;
  return { k, x, y, clip: clip(y, vw - x - W * k, Math.max(0, vh - y - H * k), x, 12) };
}
