import { useEffect, useRef, useState } from "react";
import { Guide } from "../guide/Guide";
import { useWorld } from "../world/store";
import { AppWindow } from "./AppWindow";
import { globalKey } from "./desk";
import { FilePicker } from "./FilePicker";
import { PaintWindow } from "./PaintWindow";
import { Pins } from "./Pins";
import { Taskbar } from "./Taskbar";
import { setUi, useUi } from "./ui";

/** 截图和钉图菜单各是一个盖满屏幕的透明窗口，用的是正式程序的页面；平时藏着。 */
function Overlay({ page, shown }: { page: string; shown: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (shown) frame.current?.contentWindow?.focus();
  }, [shown]);
  return <iframe ref={frame} title={page} src={`./${page}.html`} className="d-overlay" data-shown={shown || undefined} data-nosnap="" />;
}

export function Desktop() {
  const world = useWorld();
  const ui = useUi();
  const [, resized] = useState(0);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => globalKey(event);
    const size = () => resized((n) => n + 1);
    const menu = (event: Event) => event.preventDefault();
    addEventListener("keydown", keys, { capture: true });
    addEventListener("resize", size);
    addEventListener("contextmenu", menu);
    return () => {
      removeEventListener("keydown", keys, { capture: true });
      removeEventListener("resize", size);
      removeEventListener("contextmenu", menu);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = world.theme;
    for (const frame of document.querySelectorAll("iframe"))
      if (frame.contentDocument) frame.contentDocument.documentElement.dataset.theme = world.theme;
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
      <Guide />
      <Taskbar />
      <Pins />
      {ui.picker && <FilePicker picker={ui.picker} />}
      <Overlay page="menu" shown={ui.menu !== null} />
      <Overlay page="capture" shown={ui.capture !== null} />
    </div>
  );
}
