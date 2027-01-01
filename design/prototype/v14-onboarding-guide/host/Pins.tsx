// 桌面钉图的替身。正式的钉图是另一个进程画的原生窗口；这里照它的手势：拖动移动，右下角拖动或滚轮缩放，
// Ctrl+滚轮调透明度，H/V 翻转，R 旋转，Esc 关闭，右键出正式的菜单。
import { type CSSProperties, useEffect, useEffectEvent, useRef } from "react";
import { type Pin, useWorld } from "../world/store";
import { passing } from "../guide/flow";
import { appWindow, closePin, editPin, openPinMenu, signals, tellPin } from "./desk";
import { setUi, ui as current, useUi } from "./ui";

const MIN_SCALE = 0.05;
const MAX_SCALE = 10;
export const pinBox = (pin: Pin) => {
  const turned = pin.rotation % 180 !== 0;
  const w = pin.w * pin.scale;
  const h = pin.h * pin.scale;
  return { x: pin.x, y: pin.y, w: turned ? h : w, h: turned ? w : h };
};
/** 让开的钉图看不见，也不接按键。 */
const away = (id: string) => current.aside.split(",").includes(id);

function zoomAt(pin: Pin, factor: number, x: number, y: number) {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, pin.scale * factor));
  const k = scale / pin.scale;
  editPin(pin.id, () => ({ scale, x: x - (x - pin.x) * k, y: y - (y - pin.y) * k }));
}

function PinView({ pin, focused, flash, aside, note }: { pin: Pin; focused: boolean; flash: boolean; aside: boolean; note?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const held = useRef<{ x: number; y: number; pin: Pin; corner: boolean; far: boolean } | null>(null);
  const box = pinBox(pin);
  const wheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault();
    if (pin.locked) return;
    const up = event.deltaY < 0;
    if (event.ctrlKey) return editPin(pin.id, (one) => ({ opacity: Math.min(1, Math.max(0.1, one.opacity + (up ? 0.1 : -0.1))) }));
    zoomAt(pin, up ? 1.1 : 1 / 1.1, event.clientX, event.clientY);
  });
  useEffect(() => {
    const node = root.current!;
    const listen = (event: WheelEvent) => wheel(event);
    node.addEventListener("wheel", listen, { passive: false });
    return () => node.removeEventListener("wheel", listen);
  }, []);
  const source = pin.kind === "capture" ? `/__capture/${pin.imageId}` : `/__thumb/${pin.libraryId}/${pin.imageId}/full`;
  const picture: CSSProperties = {
    width: pin.w * pin.scale,
    height: pin.h * pin.scale,
    transform: `translate(-50%, -50%) rotate(${pin.rotation}deg) scale(${pin.flipH ? -1 : 1}, ${pin.flipV ? -1 : 1})`,
  };
  const crop = pin.crop;
  return (
    <div
      ref={root}
      className="d-pin"
      data-pin={pin.id}
      data-focused={focused || undefined}
      data-flash={flash || undefined}
      data-locked={pin.locked || undefined}
      data-aside={aside || undefined}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onPointerDown={(event) => {
        setUi({ focusPin: pin.id, start: false, tray: false, trayMenu: false });
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const corner = event.clientX > box.x + box.w - 18 && event.clientY > box.y + box.h - 18;
        held.current = { x: event.clientX, y: event.clientY, pin, corner, far: false };
        passing.dragging = true;
      }}
      onPointerMove={(event) => {
        const from = held.current;
        // 指针真的移到这张上，按键就归它，粉边跟着过来。指针没动时（刚钉下、刚截完），还归刚才那张。
        if (!from) {
          if ((event.movementX || event.movementY) && current.focusPin !== pin.id) setUi({ focusPin: pin.id });
          return;
        }
        const dx = event.clientX - from.x;
        const dy = event.clientY - from.y;
        if (from.pin.locked) return;
        if (from.corner) {
          const start = pinBox(from.pin);
          const factor = Math.max((start.w + dx) / start.w, (start.h + dy) / start.h);
          editPin(pin.id, () => ({ scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, from.pin.scale * factor)) }));
        } else editPin(pin.id, () => ({ x: from.pin.x + dx, y: from.pin.y + dy }));
        from.far ||= Math.hypot(dx, dy) > 24;
      }}
      onPointerUp={() => {
        const from = held.current;
        held.current = null;
        passing.dragging = false;
        if (from?.pin.locked && from.far) tellPin(pin.id, "已锁定，右键可以解锁");
        else if (from?.far) signals.saw("moved", pin.id);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        openPinMenu(pin, event.clientX, event.clientY);
      }}
    >
      <div className="d-pin-clip" style={{ opacity: pin.opacity }}>
        <div className="d-pin-turn" style={picture}>
          <img
            src={source}
            alt=""
            draggable={false}
            style={
              crop
                ? { width: "auto", maxWidth: "none", transformOrigin: "0 0", transform: `scale(${pin.scale}) translate(${-crop.x}px, ${-crop.y}px)` }
                : undefined
            }
          />
        </div>
      </div>
      {note && <span className="d-pin-note">{note}</span>}
    </div>
  );
}

export function Pins() {
  const world = useWorld();
  const ui = useUi();
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (ui.capture || ui.menu || ui.picker || event.ctrlKey || event.altKey || event.metaKey) return;
    // 按键只归有粉边的那张：看得见粉边在哪里，就知道 Esc 会关掉哪张。点一下别处，粉边收走，按键还给底下的窗口。
    const pin = world.pins.find((one) => one.id === ui.focusPin);
    if (!pin || world.pinsHidden || !world.running || away(pin.id)) return;
    const letter = event.key.toLowerCase();
    if (event.key === "Escape") closePin(pin.id);
    else if (letter === "h") editPin(pin.id, (one) => ({ flipH: !one.flipH }));
    else if (letter === "v") editPin(pin.id, (one) => ({ flipV: !one.flipV }));
    else if (letter === "r") editPin(pin.id, (one) => ({ rotation: (one.rotation + (event.shiftKey ? 270 : 90)) % 360 }));
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    const own = (event: KeyboardEvent) => key(event);
    addEventListener("keydown", own, { capture: true });
    return () => removeEventListener("keydown", own, { capture: true });
  }, []);
  // 焦点还在主窗口里时，按键先到它那里。
  useEffect(() => {
    const page = ui.appReady ? appWindow() : null;
    if (!page) return;
    const theirs = (event: KeyboardEvent) => key(event);
    page.addEventListener("keydown", theirs, { capture: true });
    return () => page.removeEventListener("keydown", theirs, { capture: true });
  }, [ui.appReady]);
  // 重新打开时，等图库的启动画面过去再放钉图，不盖在标志上。
  if (world.pinsHidden || !world.running || (world.window === "open" && !ui.appReady)) return null;
  return (
    <div className="d-pins">
      {world.pins.map((pin) => (
        <PinView key={pin.id} pin={pin} focused={ui.focusPin === pin.id} flash={ui.flash === pin.id} aside={away(pin.id)} note={ui.notes[pin.id]} />
      ))}
    </div>
  );
}
