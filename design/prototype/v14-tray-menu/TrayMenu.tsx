import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ClipboardPaste, LoaderPinwheel, PanelRightClose, PanelRightOpen, Power } from "kubai-icons-react/line";
import { RailInboxIcon, RailViewfinderIcon } from "../../../src/shell/RailIcons";
import { MiniDesk } from "./MiniDesk";
import { SealBookIcon } from "./SealBook";
import { artUrl, type Action, type Peek, type TrayState } from "./model";
import type { Place } from "./place";
import { TEXT, type Lang } from "./text";

/** 菜单的宽，与小桌面的大小（宽减去两边内边距）。 */
export const MENU_W = 264;
const DESK_W = MENU_W - 16;
const DESK_H = 138;
/** 几台显示器时按排列的高矮收一收，不留大片空。 */
const deskHeight = ({ monitors }: TrayState) => {
  if (monitors.length < 2) return DESK_H;
  const span = (at: "x" | "y", size: "w" | "h") =>
    Math.max(...monitors.map((m) => m.rect[at] + m.rect[size])) - Math.min(...monitors.map((m) => m.rect[at]));
  return Math.min(DESK_H, Math.round(((DESK_W - 16) * span("y", "h")) / span("x", "w")) + 16);
};
/** 指针路过时不演，停一下才演。 */
const PEEK_DELAY = 60;

/** 书签（design/logo-kit/symbols/bookmark-standard-day.svg，原样）。 */
const Bookmark = () => (
  <svg className="tm-mark" viewBox="48 8 160 240" width="14" height="21" aria-hidden="true">
    <path
      fill="currentColor"
      fillRule="evenodd"
      d="M82 20 H174 A18 18 0 0 1 192 38 V236 L128 192 L64 236 V38 A18 18 0 0 1 82 20 Z M116 117.8 A26 26 0 1 1 140 117.8 L147 158 H109 Z"
    />
  </svg>
);

type ItemProps = {
  id: Action;
  label?: string;
  className: string;
  disabled?: boolean;
  checked?: boolean;
  /** 只有图标、或要说明原因的项：停一下才出现的名称。 */
  tip?: string;
  children: ReactNode;
};

/**
 * 托盘图标的右键菜单。一张从任务栏边升起来的纸：离图标近的一头是两个大键，中间是小桌面，最远的一头是打开、安全模式和退出。
 * 任务栏在上面时整张上下倒过来，常用的仍在手边。自己不决定放在哪里（place.ts），也不做事，只把选中的动作交出去。
 */
export function TrayMenu({
  state,
  place,
  lang,
  byKeyboard,
  act,
  close,
  forcePeek = null,
}: {
  state: TrayState;
  place: Place | null;
  lang: Lang;
  byKeyboard: boolean;
  act: (action: Action) => void;
  close: () => void;
  /** 只给截图用：停在某一项的预演上。 */
  forcePeek?: Peek | null;
}) {
  const t = TEXT[lang];
  const root = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const [hovered, setHovered] = useState<Peek | null>(null);
  const [input, setInput] = useState<"pointer" | "keyboard">(byKeyboard ? "keyboard" : "pointer");
  const peek = forcePeek ?? hovered;

  const { pins, tucked, clip, safe, news, quitting, keys } = state;
  const allTucked = pins.length > 0 && pins.every((p) => tucked.has(p.id));
  const near = place?.near ?? "bottom";

  // 键盘打开时落在第一个大键上；鼠标打开时焦点只在菜单上，没有哪一项先亮着。
  useLayoutEffect(() => {
    if (!place) return;
    (byKeyboard ? root.current?.querySelector<HTMLElement>('[data-id="capture"]') : root.current)?.focus({ preventScroll: true });
  }, [place !== null, byKeyboard]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const show = (next: Peek | null, wait = PEEK_DELAY) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHovered(next), wait);
  };

  // 行按看到的上下次序走。在菜单里用方向键时，一行里左右走，上下换行，都首尾相接。
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    const rows = [...root.current!.querySelectorAll<HTMLElement>(".tm-row")]
      .map((row) => [...row.querySelectorAll<HTMLElement>("[data-id]")])
      .sort((a, b) => a[0].getBoundingClientRect().top - b[0].getBoundingClientRect().top);
    const flat = rows.flat();
    const now = document.activeElement as HTMLElement;
    const r = rows.findIndex((row) => row.includes(now));
    const first = flat.find((el) => el.dataset.id === "capture")!;
    let to: HTMLElement | undefined;
    const step = (by: number) => flat[(flat.indexOf(now) + by + flat.length) % flat.length];
    const vertical = (by: number) => {
      const row = rows[(r + by + rows.length) % rows.length];
      const x = now.getBoundingClientRect().left;
      return row.reduce((a, b) =>
        Math.abs(b.getBoundingClientRect().left - x) < Math.abs(a.getBoundingClientRect().left - x) ? b : a,
      );
    };
    if (e.key === "Tab") to = r < 0 ? first : step(e.shiftKey ? -1 : 1);
    else if (e.key === "Home") to = flat[0];
    else if (e.key === "End") to = flat[flat.length - 1];
    else if (e.key.startsWith("Arrow") && r < 0) to = first;
    else if (e.key === "ArrowDown") to = vertical(1);
    else if (e.key === "ArrowUp") to = vertical(-1);
    else if (e.key === "ArrowRight") to = step(1);
    else if (e.key === "ArrowLeft") to = step(-1);
    if (!to) return;
    e.preventDefault();
    setInput("keyboard");
    to.focus({ preventScroll: true });
  };

  const item = ({ id, label, className, disabled, checked, tip, children }: ItemProps) => (
    <button
      key={id}
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      aria-label={label}
      aria-disabled={disabled || undefined}
      tabIndex={-1}
      data-id={id}
      className={className}
      onPointerEnter={() => show(id === "seal" || disabled ? null : id)}
      onFocus={() => show(id === "seal" || disabled ? null : id, 0)}
      onClick={() => !disabled && act(id)}
    >
      {children}
      {tip && (
        <span className="tm-tip" aria-hidden="true">
          {tip}
        </span>
      )}
    </button>
  );

  const Tuck = allTucked ? PanelRightOpen : PanelRightClose;
  const style = {
    "--tm-tail": place ? `${place.tail}px` : undefined,
    left: place?.x ?? 0,
    top: place?.y ?? 0,
    width: MENU_W,
    visibility: place ? undefined : "hidden",
  } as CSSProperties;

  return (
    <div
      ref={root}
      role="menu"
      aria-label={t.menu}
      tabIndex={-1}
      className="tm"
      data-side={place?.side}
      data-near={near}
      data-input={input}
      data-ready={place ? "" : undefined}
      style={style}
      onKeyDown={onKeyDown}
      onPointerMove={() => input === "keyboard" && setInput("pointer")}
      onPointerLeave={() => show(null)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="tm-tail" aria-hidden="true" />

      <div className="tm-row tm-far" role="group">
        {item({
          id: "open",
          className: "tm-btn tm-open",
          children: (
            <>
              <Bookmark />
              <span className="k-label">{t.open}</span>
            </>
          ),
        })}
        {item({
          id: "seal",
          className: "tm-btn tm-seal",
          label: safe ? t.sealOn : t.sealOff,
          tip: safe ? t.sealOn : t.sealOff,
          checked: safe,
          children: <SealBookIcon sealed={safe} />,
        })}
        {item({
          id: "quit",
          className: "tm-btn tm-quit",
          disabled: quitting,
          label: quitting ? t.quitting : undefined,
          tip: quitting ? t.quitting : undefined,
          children: (
            <>
              {quitting ? <LoaderPinwheel className="k-spinner" size={15} strokeWidth={1.75} trigger="none" /> : <Power size={15} strokeWidth={1.75} trigger="parent" />}
              <span className="k-label">{t.quit}</span>
            </>
          ),
        })}
      </div>

      {news > 0 && (
        <div className="tm-row">
          {item({
            id: "news",
            className: "tm-btn tm-news",
            label: t.newsOf(news),
            children: (
              <>
                <span className="tm-ic rail-ic-subscriptions">
                  <RailInboxIcon size={18} strokeWidth={1.75} />
                </span>
                <span className="k-label">{t.news}</span>
                <span className="tm-count">{news > 99 ? "99+" : news}</span>
              </>
            ),
          })}
        </div>
      )}

      <div className="tm-row">
        {item({
          id: "tuck",
          className: "tm-desk",
          disabled: pins.length === 0,
          label: pins.length === 0 ? t.noPins : allTucked ? t.untuckOf(pins.length) : t.tuckOf(pins.length),
          children: (
            <>
              <MiniDesk state={state} peek={peek} width={DESK_W} height={deskHeight(state)} />
              <span className="tm-desk-foot">
                <Tuck size={18} strokeWidth={1.75} trigger="parent" />
                <span className="k-label">{pins.length === 0 ? t.noPins : allTucked ? t.untuck : t.tuck}</span>
                {keys.tuck && pins.length > 0 && <kbd className="tm-kbd">{keys.tuck}</kbd>}
              </span>
            </>
          ),
        })}
      </div>

      <div className="tm-row tm-keys">
        {item({
          id: "capture",
          className: "tm-key",
          children: (
            <>
              <span className="tm-key-top">
                <span className="tm-ic rail-ic-captures">
                  <RailViewfinderIcon size={20} strokeWidth={1.75} />
                </span>
                {keys.capture && <kbd className="tm-kbd">{keys.capture}</kbd>}
              </span>
              <span className="k-label">{t.capture}</span>
            </>
          ),
        })}
        {item({
          id: "clip",
          className: "tm-key",
          disabled: !clip,
          children: (
            <>
              <span className="tm-key-top">
                {clip && !safe ? (
                  <span className="tm-thumb" style={{ aspectRatio: clip.ratio, backgroundImage: `url(${artUrl(clip.art)})` }} />
                ) : (
                  <ClipboardPaste size={20} strokeWidth={1.75} trigger="parent" />
                )}
                {keys.clip && clip && <kbd className="tm-kbd">{keys.clip}</kbd>}
              </span>
              <span className="k-label">{clip ? t.clip : t.noClip}</span>
            </>
          ),
        })}
      </div>
    </div>
  );
}
