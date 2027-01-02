import { useEffect, useRef, useState } from "react";
import { useWorld } from "../world/store";
import { AppWindow } from "./AppWindow";
import { globalKey } from "./desk";
import { FilePicker } from "./FilePicker";
import { PaintWindow } from "./PaintWindow";
import { Pins } from "./Pins";
import { Taskbar } from "./Taskbar";
import { barBox, setUi, useUi } from "./ui";

/** 截图和钉图菜单各是一个盖满屏幕的透明窗口，用的是正式程序的页面；平时藏着。 */
function Overlay({ page, shown }: { page: string; shown: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (shown) frame.current?.contentWindow?.focus();
  }, [shown]);
  return <iframe ref={frame} title={page} src={`./${page}.html`} className="d-overlay" data-shown={shown || undefined} data-nosnap="" />;
}

/** 教程条的小窗口：位置和大小照 docs/research/v14-guide-window.md，里面是 src/guide/GuideStrip.tsx。 */
function StripWindow() {
  const box = barBox();
  return (
    <iframe
      title="strip"
      src="./strip.html"
      className="d-strip"
      data-nosnap=""
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, visibility: useUi().capture ? "hidden" : undefined }}
    />
  );
}

export function Desktop() {
  const world = useWorld();
  const ui = useUi();
  const [, resized] = useState(0);
  const [warm, setWarm] = useState(world.window !== "open");
  useEffect(() => {
    if (!ui.appReady || warm) return;
    const timer = setTimeout(() => setWarm(true), 1200);
    return () => clearTimeout(timer);
  }, [ui.appReady, warm]);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => globalKey(event);
    const size = () => resized((n) => n + 1);
    const menu = (event: Event) => event.preventDefault();
    addEventListener("keydown", keys, { capture: true });
    addEventListener("resize", size);
    addEventListener("contextmenu", menu);
    // 文件掉在窗口外面时，别让浏览器跳去打开它。
    addEventListener("dragover", menu);
    addEventListener("drop", menu);
    return () => {
      removeEventListener("keydown", keys, { capture: true });
      removeEventListener("resize", size);
      removeEventListener("contextmenu", menu);
      removeEventListener("dragover", menu);
      removeEventListener("drop", menu);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = world.theme;
    for (const frame of document.querySelectorAll("iframe"))
      if (frame.contentDocument?.documentElement) frame.contentDocument.documentElement.dataset.theme = world.theme;
  }, [world.theme]);
  return (
    <div
      className="d-desktop"
      onPointerDown={(event) => {
        if ((event.target as Element).closest(".d-pop, .d-taskbar, .d-pin")) return;
        if (ui.start || ui.tray || ui.trayMenu || ui.focusPin) setUi({ start: false, tray: false, trayMenu: false, focusPin: null });
      }}
    >
      <div className="d-wall" aria-hidden="true" />
      <PaintWindow />
      {world.window !== "closed" && <AppWindow key={ui.session} />}
      {ui.strip && <StripWindow />}
      <Taskbar />
      <Pins />
      {ui.picker && <FilePicker picker={ui.picker} />}
      {/* 主窗口先画出来，这两个平时藏着的窗口再加载。 */}
      {(warm || ui.menu) && <Overlay page="menu" shown={ui.menu !== null} />}
      {(warm || ui.capture) && <Overlay page="capture" shown={ui.capture !== null} />}
    </div>
  );
}
