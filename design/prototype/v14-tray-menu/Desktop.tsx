// 菜单所在的环境：一台（或两台）Windows 11 桌面，上面开着绘画软件、摆着钉图。全是画出来的，只为看菜单在真实大小下的样子。
import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { BatteryMedium, ChevronUp, Folder, Globe, Lock, Paintbrush, Search, Volume2, Wifi, XSmall } from "kubai-icons-react/line";
import { TrayIcon } from "./TrayIcon";
import { artUrl, pinRect, tuck, type Monitor, type TrayState } from "./model";
import type { Rect, Side } from "./place";

export const BAR = 48;
const SLIVER = 6;

export type Shell = { bar: Side; shell: "light" | "dark"; overflow: boolean; running: boolean };

const Start = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
    <path fill="#2f8fe6" d="M1 1h8.4v8.4H1zM10.6 1H19v8.4h-8.4zM1 10.6h8.4V19H1zM10.6 10.6H19V19h-8.4z" />
  </svg>
);

function PaintApp() {
  return (
    <div className="pa">
      <div className="pa-title">
        <Paintbrush size={14} strokeWidth={1.75} trigger="none" />
        <span>未命名 1  (4961 x 7016 px 350dpi  62%)</span>
      </div>
      <div className="pa-body">
        <div className="pa-tools">
          {Array.from({ length: 16 }, (_, i) => (
            <i key={i} data-on={i === 3 || undefined} />
          ))}
        </div>
        <div className="pa-canvas">
          <img src={artUrl("3-color")} alt="" />
        </div>
        <div className="pa-side">
          <div className="pa-wheel" />
          <div className="pa-layers">
            {["线稿", "上色 2", "上色", "草稿", "纸张"].map((name, i) => (
              <span key={name} data-on={i === 1 || undefined}>
                <i />
                {name}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 一台显示器。里面一律按这台的 CSS 像素排，外面用 zoom 缩到观看大小。 */
export function Screen({
  monitor,
  state,
  shell,
  main,
  zoom,
  origin,
  paint,
  onIcon,
  onIconRect,
  children,
  appWindow,
}: {
  monitor: Monitor;
  state: TrayState;
  shell: Shell;
  main: boolean;
  zoom: number;
  origin: { x: number; y: number };
  paint: boolean;
  onIcon: (how: "left" | "right" | "key", e?: MouseEvent) => void;
  /** 图标在这台显示器里的矩形，CSS 像素。 */
  onIconRect: (r: Rect) => void;
  children?: ReactNode;
  appWindow?: ReactNode;
}) {
  const icon = useRef<HTMLButtonElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(shell.overflow);
  const { scale, rect } = monitor;
  const w = rect.w / scale;
  const h = rect.h / scale;

  useLayoutEffect(() => setOpen(shell.overflow), [shell.overflow]);
  useLayoutEffect(() => {
    if (!main || !icon.current || !screen.current) return;
    const a = icon.current.getBoundingClientRect();
    const b = screen.current.getBoundingClientRect();
    const k = b.width / w;
    onIconRect({ x: (a.x - b.x) / k, y: (a.y - b.y) / k, w: a.width / k, h: a.height / k });
  }, [main, w, h, zoom, shell.bar, shell.overflow, shell.running, open]);

  const tray = main && shell.running && (
    <button
      ref={icon}
      type="button"
      className="tb-tray"
      aria-label={state.news ? `Kinshoko (${state.news})` : "Kinshoko"}
      title={state.news ? `Kinshoko (${state.news})` : "Kinshoko"}
      onClick={() => onIcon("left")}
      onContextMenu={(e) => {
        e.preventDefault();
        onIcon("right", e);
      }}
      onKeyDown={(e) => {
        if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
        e.preventDefault();
        onIcon("key");
      }}
    >
      <TrayIcon news={state.news} />
    </button>
  );

  const here = (r: Rect): Rect => ({ x: (r.x - rect.x) / scale, y: (r.y - rect.y) / scale, w: r.w / scale, h: r.h / scale });
  const box = { x: 0, y: 0, w, h };

  return (
    <div
      ref={screen}
      className="sc"
      data-shell={shell.shell}
      style={{ left: origin.x, top: origin.y, width: w, height: h, zoom } as CSSProperties}
    >
      <div className="sc-paper" />
      <div className="sc-work" data-bar={shell.bar}>
        {paint && main && <PaintApp />}
      </div>
      {appWindow}
      {shell.running &&
        state.pins
          .filter((p) => p.monitor === monitor.id)
          .map((p) => {
            const home = here(pinRect(p, monitor));
            const to = state.tucked.has(p.id) ? tuck(home, box, SLIVER) : home;
            const sealed = state.safe && p.rated;
            return (
              <div
                key={p.id}
                className="pin"
                data-sealed={sealed || undefined}
                style={{ left: home.x, top: home.y, width: home.w, height: home.h, transform: `translate(${to.x - home.x}px, ${to.y - home.y}px)` }}
              >
                <i style={{ backgroundImage: `url(${artUrl(p.art)})` }} />
                {sealed && <Lock size={18} strokeWidth={1.75} trigger="none" />}
              </div>
            );
          })}
      <div className="tb" data-bar={shell.bar}>
        <div className="tb-apps">
          <span><Start /></span>
          <span><Search size={20} strokeWidth={1.75} trigger="none" /></span>
          <span><Folder size={20} strokeWidth={1.75} trigger="none" /></span>
          <span><Globe size={20} strokeWidth={1.75} trigger="none" /></span>
          <span data-on=""><Paintbrush size={20} strokeWidth={1.75} trigger="none" /></span>
        </div>
        <div className="tb-right">
          {main && (
            <button type="button" className="tb-tray" aria-label="显示隐藏的图标" onClick={() => setOpen((v) => !v)}>
              <ChevronUp size={14} strokeWidth={2} trigger="none" />
            </button>
          )}
          {!shell.overflow && tray}
          {main && <span className="tb-ime">中</span>}
          {main && (
            <span className="tb-sys">
              <Wifi size={16} strokeWidth={1.75} trigger="none" />
              <Volume2 size={16} strokeWidth={1.75} trigger="none" />
              <BatteryMedium size={16} strokeWidth={1.75} trigger="none" />
            </span>
          )}
          <span className="tb-clock">
            <b>21:36</b>
            <b>2027/1/1</b>
          </span>
        </div>
      </div>
      {shell.overflow && open && main && (
        <div className="ov" data-bar={shell.bar}>
          <span><i style={{ background: "#58a65c" }} /></span>
          {tray}
          <span><i style={{ background: "#d9822b", borderRadius: 8 }} /></span>
          <span><i style={{ background: "#7a8699" }} /></span>
          <span><i style={{ background: "#4a7bd0", borderRadius: 8 }} /></span>
        </div>
      )}
      {children}
    </div>
  );
}

/** 假的主窗口：正式界面在样本后端上的截图。 */
export function AppWindow({ theme, close, news }: { theme: "light" | "dark"; close: () => void; news: boolean }) {
  return (
    <div className="aw" data-news={news || undefined}>
      <img src={artUrl(`app-${theme}`)} alt="Kinshoko 主窗口" />
      <button type="button" aria-label="关闭" onClick={close}>
        <XSmall size={14} strokeWidth={1.75} trigger="none" />
      </button>
    </div>
  );
}
