// “常驻”这一步右下角的放大镜：把任务栏最右边那一小块放大，让人认得出图标停在哪。
import type { CSSProperties } from "react";
import type { Camera, Layout, Viewport } from "./camera";
import { AppIcon, Tray } from "./Desk";
import { T } from "./text";

/** 窗口开着、窗口关了图标还在、窗口关了也退出、电脑关着、开机后在右下角、开机后没有。 */
export type StayMoment = "open" | "closed" | "quit" | "dark" | "boot" | "bare";

const ZOOM = 2;
const BEZEL = 7;

/** 显示器的外框，垫在桌面下面。 */
export function Monitor({ shot, desk }: { shot: Camera; desk: Layout }) {
  return (
    <div
      className="g-monitor"
      style={{ left: shot.x - BEZEL, top: shot.y - BEZEL, width: desk.W * shot.k + BEZEL * 2, height: desk.H * shot.k + BEZEL * 2 }}
    />
  );
}

export function StayLens({ shot, desk, view, moment, resident }: { shot: Camera; desk: Layout; view: Viewport; moment: StayMoment; resident: boolean }) {
  const right = shot.x + desk.W * shot.k;
  const bottom = shot.y + desk.H * shot.k + BEZEL;
  const width = Math.min(400, view.vw - 540);
  const top = bottom + 56;
  // 屏幕上被放大的那一小块：任务栏最右边。
  const source = { w: (width / ZOOM) * shot.k, h: desk.taskbar * shot.k };
  return (
    <>
      <svg className="g-beam" width={view.vw} height={view.vh} aria-hidden="true">
        <path d={`M${right - source.w} ${bottom} L${right} ${bottom} L${right} ${top} L${right - width} ${top}Z`} />
      </svg>
      <div className="g-lens" style={{ left: right - width, top, width }}>
        <div className="g-lens-bar" style={{ "--zoom": ZOOM } as CSSProperties} data-dark={moment === "dark" || undefined}>
          <Tray resident={resident}>
            <span className="g-tray-app" data-shown={resident || undefined} data-fresh={moment === "closed" || moment === "boot" || undefined}>
              <AppIcon size={17} />
            </span>
          </Tray>
        </div>
        <p>
          <b>{moment === "dark" || moment === "boot" || moment === "bare" ? T.stay.sceneBoot : T.stay.sceneClose}</b>
          <span>{T.stay.where}</span>
        </p>
      </div>
    </>
  );
}
