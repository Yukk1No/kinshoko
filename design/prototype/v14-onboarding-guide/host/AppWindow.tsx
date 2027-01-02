// 主窗口的外框：无边框窗口，标题栏由界面自己画；这里只管位置、缩放边和阴影。
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { change, fact, useWorld } from "../world/store";
import { focusApp } from "./desk";
import { barShown } from "../guide/flow";
import { BAR, frameOf, setUi, TASKBAR, useUi } from "./ui";

const EDGES = ["n", "e", "s", "w", "ne", "se", "sw", "nw"] as const;
const MIN = { w: 640, h: 480 };

export function AppWindow() {
  const world = useWorld();
  const ui = useUi();
  const frame = frameOf();
  const grip = useRef<{ edge: string; x: number; y: number; from: ReturnType<typeof frameOf> } | null>(null);
  const page = useRef<HTMLIFrameElement>(null);
  /** 拖边时窗框跟着手走，里面的页面等手停一下再排：调色盘开着时重排一次要几百毫秒。 */
  const [held, setHeld] = useState<{ w: number; h: number } | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // 主界面画出来之后，教程才上场。
  useEffect(() => {
    // 新开的窗口没有查找条件，上次找到一半的记号作废，不然一打开就算“清掉了”。
    fact({ colored: false, typed: false });
    const timer = setInterval(() => {
      const doc = page.current?.contentDocument;
      if (!doc?.querySelector(".rail-foot, .welcome-card")) return;
      clearInterval(timer);
      setUi({ appReady: true });
      focusApp();
    }, 60);
    return () => clearInterval(timer);
  }, []);
  // 从欢迎页换到图片墙时，三个窗口按钮的图标会偏 5 像素（src/ui/WinCtrls.tsx 量早了），缩放一次就正了；这里替它量一次。
  const libraries = world.libraries.length;
  // biome-ignore lint: 只在图库个数变化后补一次
  useEffect(() => {
    const timers = [300, 900].map((ms) => setTimeout(() => page.current?.contentWindow?.dispatchEvent(new Event("resize")), ms));
    return () => timers.forEach(clearTimeout);
  }, [libraries]);
  const size = (event: PointerEvent) => {
    const held = grip.current;
    if (!held) return;
    const { edge, from } = held;
    const dx = event.clientX - held.x;
    const dy = event.clientY - held.y;
    const next = { ...from };
    if (edge.includes("e")) next.w = Math.max(MIN.w, from.w + dx);
    if (edge.includes("s")) next.h = Math.min(innerHeight - TASKBAR - from.y - (barShown() ? BAR.h + BAR.gap * 2 : 0), Math.max(MIN.h, from.h + dy));
    if (edge.includes("w")) {
      next.w = Math.max(MIN.w, from.w - dx);
      next.x = from.x + from.w - next.w;
    }
    if (edge.includes("n")) {
      next.h = Math.max(MIN.h, Math.min(from.y + from.h, from.h - dy));
      next.y = from.y + from.h - next.h;
    }
    change((draft) => void (draft.frame = next));
    clearTimeout(settle.current);
    settle.current = setTimeout(() => grip.current && setHeld({ w: next.w, h: next.h }), 140);
  };
  return (
    <>
    <section
      className="d-app"
      aria-label="Kinshoko"
      data-front={ui.front === "app" || undefined}
      data-max={world.maximized || undefined}
      data-hidden={world.window !== "open" || undefined}
      data-sizing={held !== null || undefined}
      style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}
    >
      <iframe title="Kinshoko" src="./window.html" className="d-app-page" ref={page} style={held ? { width: held.w, height: held.h } : undefined} />
    </section>
    {/* 缩放边另成一层：教程的整页盖住窗口时，照样能拖大小。 */}
    {!world.maximized && world.window === "open" && (
      <div className="d-edges" data-nosnap="" data-front={ui.front === "app" || undefined} style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}>
        {EDGES.map((edge) => (
          <i
            key={edge}
            className="d-edge"
            data-edge={edge}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              grip.current = { edge, x: event.clientX, y: event.clientY, from: frameOf() };
              setHeld({ w: frame.w, h: frame.h });
              setUi({ front: "app" });
            }}
            onPointerMove={size}
            onPointerUp={() => {
              grip.current = null;
              clearTimeout(settle.current);
              setHeld(null);
            }}
          />
        ))}
      </div>
    )}
    </>
  );
}
