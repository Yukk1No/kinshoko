// 画师的电脑桌面：绘画软件、Kinshoko 小窗、网页、钉图和任务栏。正式版里钉图、框选和右下角图标是 Windows 原生的，这里画替身。
import { type PointerEvent as Pointer, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Brush, Copy, Globe, LayoutDashboard, Pin as PinIcon, Search, Wifi, Volume2, ChevronUp, XSmall } from "kubai-icons-react/line";
import { BrandMark } from "../../../src/ui/BrandMark";
import type { Layout } from "./camera";
import { instant } from "./motion";
import { artUrl } from "./state";

export type Rect = { x: number; y: number; w: number; h: number };
export type PinData = { id: string; from: Rect; to: Rect; source: string; /** 只截了图的一块时，整图相对这一块的位置（比例）。 */ crop?: Rect };

/** 钉图：飞到位以后能拖、能用滚轮缩放。 */
export function Pin({ pin, scale, hidden, onClose }: { pin: PinData; scale: number; hidden: boolean; onClose: () => void }) {
  const [rect, setRect] = useState(instant() ? pin.to : pin.from);
  const [flying, setFlying] = useState(!instant());
  const held = useRef<{ x: number; y: number; rect: Rect } | null>(null);
  const element = useRef<HTMLDivElement>(null);
  // biome-ignore lint: 只在钉住和落点变化时移动
  useEffect(() => {
    if (instant()) return setRect(pin.to);
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setRect(pin.to)));
    return () => cancelAnimationFrame(frame);
  }, [pin.to.x, pin.to.y, pin.to.w]);
  useEffect(() => {
    const node = element.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      setFlying(false);
      setRect((now) => {
        const w = Math.max(120, Math.min(900, now.w * (event.deltaY < 0 ? 1.08 : 1 / 1.08)));
        const ratio = w / now.w;
        const box = node.getBoundingClientRect();
        const px = (event.clientX - box.left) / box.width;
        const py = (event.clientY - box.top) / box.height;
        return { x: now.x - (w - now.w) * px, y: now.y - (now.h * ratio - now.h) * py, w, h: now.h * ratio };
      });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  });
  const move = (event: Pointer) => {
    const start = held.current;
    if (!start) return;
    setRect({ ...start.rect, x: start.rect.x + (event.clientX - start.x) / scale, y: start.rect.y + (event.clientY - start.y) / scale });
  };
  return (
    <div
      ref={element}
      className="g-pin"
      tabIndex={-1}
      data-target={`pin-${pin.id}`}
      data-flying={flying || undefined}
      data-hidden={hidden || undefined}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      onTransitionEnd={() => setFlying(false)}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.focus({ preventScroll: true });
        setFlying(false);
        held.current = { x: event.clientX, y: event.clientY, rect };
      }}
      onPointerMove={move}
      onPointerUp={() => {
        held.current = null;
      }}
      onKeyDown={(event) => event.key === "Escape" && onClose()}
    >
      <img
        src={pin.source}
        alt=""
        draggable={false}
        style={
          pin.crop && {
            position: "absolute",
            left: `${pin.crop.x * 100}%`,
            top: `${pin.crop.y * 100}%`,
            width: `${pin.crop.w * 100}%`,
            height: `${pin.crop.h * 100}%`,
          }
        }
      />
    </div>
  );
}

export function Web({ desk, away, picture }: { desk: Layout; away: boolean; picture: RefObject<HTMLImageElement | null> }) {
  const { x, y, w, h } = desk.web;
  return (
    <div className="g-window g-web" data-away={away || undefined} style={{ left: x, top: y, width: w, height: h }} aria-hidden="true">
      <header>
        <ArrowLeft size={14} strokeWidth={1.75} trigger="none" />
        <span>秋天的树，图片</span>
        <i />
      </header>
      <div className="g-web-page">
        <img ref={picture} src={artUrl("web-tree")} alt="" draggable={false} data-target="tree" />
        <img src={artUrl("a14")} alt="" draggable={false} />
      </div>
    </div>
  );
}

const grips = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export type Frame = { rect: Rect; held: boolean };

/** 框选屏幕：样子照正式的截图窗口（src/desktop/CaptureOverlay.tsx）。 */
export function Capture({
  desk,
  scale,
  frame,
  onFrame,
  onPin,
  onCancel,
}: {
  desk: Layout;
  scale: number;
  frame: Frame | null;
  onFrame: (frame: Frame | null) => void;
  onPin: () => void;
  onCancel: () => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const at = (event: Pointer) => {
    const box = layer.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale };
  };
  const rect = frame?.rect;
  const below = rect && rect.y + rect.h + 70 < desk.H;
  return (
    <div
      ref={layer}
      className="g-capture"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = at(event);
      }}
      onPointerMove={(event) => {
        const from = start.current;
        if (!from) return;
        const to = at(event);
        onFrame({
          held: true,
          rect: { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) },
        });
      }}
      onPointerUp={() => {
        start.current = null;
        if (rect) onFrame(rect.w < 24 || rect.h < 24 ? null : { rect, held: false });
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (frame) onFrame(null);
        else onCancel();
      }}
    >
      {!rect && <div className="capture-shade" />}
      {!rect && <p className="capture-tip">拖动框选，右键取消</p>}
      {rect && (
        <>
          <div className="capture-selection" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
            {!frame.held && grips.map((grip) => <span key={grip} className={`capture-handle is-${grip}`} />)}
          </div>
          {!frame.held && (
            <div
              className="k-dock g-capture-dock"
              style={{ left: rect.x + rect.w / 2, top: below ? rect.y + rect.h + 14 : rect.y + rect.h - 70 }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <span className="g-capture-size">
                {Math.round(rect.w * 1.5)} × {Math.round(rect.h * 1.5)}
              </span>
              <button type="button" className="k-dock-item" aria-label="复制" tabIndex={-1}>
                <Copy size={18} strokeWidth={1.75} trigger="none" />
              </button>
              <button type="button" className="k-dock-item g-dock-main" data-target="capture-pin" onClick={onPin}>
                <PinIcon size={18} strokeWidth={1.75} trigger="none" aria-hidden="true" />
                钉住
              </button>
              <button type="button" className="k-dock-item" aria-label="取消" onClick={onCancel}>
                <XSmall size={18} strokeWidth={1.75} trigger="none" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function AppIcon({ size = 18 }: { size?: number }) {
  return (
    <span className="g-app-icon" style={{ width: size, height: size }}>
      <BrandMark size={size * 0.98} />
    </span>
  );
}

/** 任务栏。图标只用通用形状，不画任何系统商标。 */
export function Taskbar({ open, web, resident }: { open: boolean; web: boolean; resident: boolean }) {
  return (
    <div className="g-taskbar" aria-hidden="true">
      <div className="g-taskbar-apps">
        <span>
          <LayoutDashboard size={17} strokeWidth={1.75} trigger="none" />
        </span>
        <span>
          <Search size={17} strokeWidth={1.75} trigger="none" />
        </span>
        <span data-open>
          <Brush size={17} strokeWidth={1.75} trigger="none" />
        </span>
        <span data-open={web || undefined}>
          <Globe size={17} strokeWidth={1.75} trigger="none" />
        </span>
        {open && (
          <span data-open>
            <AppIcon />
          </span>
        )}
      </div>
      <Tray resident={resident} />
    </div>
  );
}

export function Tray({ resident, children }: { resident: boolean; children?: ReactNode }) {
  return (
    <div className="g-tray">
      <span className="g-tray-more" data-has={resident || undefined}>
        <ChevronUp size={14} strokeWidth={2} trigger="none" />
      </span>
      {children ?? (
        <span className="g-tray-app" data-shown={resident || undefined}>
          <AppIcon size={17} />
        </span>
      )}
      <Wifi size={15} strokeWidth={1.75} trigger="none" />
      <Volume2 size={15} strokeWidth={1.75} trigger="none" />
      <time>
        21:40
        <br />
        1 月 1 日
      </time>
    </div>
  );
}

/** 跟着目标走的提示圈：告诉画师下一下点哪里。 */
export function Beacon({ target, round }: { target: string | null; round?: boolean }) {
  const ring = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!target) return;
    let frame = 0;
    const follow = () => {
      const node = ring.current;
      const box = document.querySelector(`[data-target="${target}"]`)?.getBoundingClientRect();
      if (node) {
        node.style.opacity = box?.width ? "1" : "0";
        if (box)
          Object.assign(node.style, {
            left: `${box.left - 2}px`,
            top: `${box.top - 2}px`,
            width: `${box.width + 4}px`,
            height: `${box.height + 4}px`,
          });
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return target ? <div ref={ring} className="g-beacon" data-round={round || undefined} aria-hidden="true" /> : null;
}
