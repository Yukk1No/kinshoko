import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppWindow, BAR, Screen, type Shell } from "./Desktop";
import { clipSpot } from "./MiniDesk";
import { NativeMenu, type NativeItem } from "./NativeMenu";
import { Review } from "./Review";
import { MENU_W, TrayMenu } from "./TrayMenu";
import type { Action, Keys, Monitor, Peek, Pin, TrayState } from "./model";
import { placeMenu, type Rect, type Side } from "./place";
import type { Lang } from "./text";

/** 全部可调项都在地址里，截图与分享用同一个地址。 */
export type Options = {
  menu: "new" | "now" | "native";
  theme: "light" | "dark";
  shell: "light" | "dark";
  bar: Side;
  screen: "fill" | "960x540" | "dual";
  pins: "some" | "none" | "tucked" | "many";
  clip: "image" | "none";
  safe: "off" | "on";
  news: number;
  keys: "default" | "custom" | "none";
  quitting: "no" | "yes";
  icon: "bar" | "overflow";
  paint: "yes" | "no";
  lang: Lang;
};
const DEFAULTS: Options = {
  menu: "new", theme: "light", shell: "light", bar: "bottom", screen: "fill", pins: "some", clip: "image", safe: "off",
  news: 12, keys: "default", quitting: "no", icon: "bar", paint: "yes", lang: "zh",
};

const query = new URLSearchParams(location.search);
const initial = Object.fromEntries(
  Object.entries(DEFAULTS).map(([key, value]) => {
    const given = query.get(key);
    return [key, given === null ? value : typeof value === "number" ? Number(given) : given];
  }),
) as Options;

const KEYS: Record<Options["keys"], Keys> = {
  default: { capture: "F1", clip: "F3", tuck: "F4" },
  custom: { capture: "Ctrl+Alt+A", clip: "Alt+V", tuck: "F4" },
  none: {},
};

const PINS: Pin[] = [
  { id: "a", art: "pin-cozy", ratio: 1400 / 816, monitor: "1", x: 0.035, y: 0.09, w: 0.215 },
  { id: "b", art: "a08", ratio: 429 / 620, monitor: "1", x: 0.045, y: 0.36, w: 0.115 },
  { id: "c", art: "pin-spell", ratio: 1, monitor: "1", x: 0.69, y: 0.1, w: 0.14, rated: true },
  { id: "d", art: "a39", ratio: 520 / 277, monitor: "1", x: 0.72, y: 0.4, w: 0.2 },
];
const MANY: Pin[] = [
  ...PINS,
  { id: "e", art: "a12", ratio: 520 / 429, monitor: "1", x: 0.17, y: 0.37, w: 0.11 },
  { id: "f", art: "a17", ratio: 456 / 620, monitor: "1", x: 0.85, y: 0.08, w: 0.1, rated: true },
  { id: "g", art: "a21", ratio: 520 / 321, monitor: "1", x: 0.17, y: 0.58, w: 0.13 },
  { id: "h", art: "a42", ratio: 520 / 277, monitor: "1", x: 0.66, y: 0.63, w: 0.15 },
  { id: "i", art: "a48", ratio: 520 / 215, monitor: "1", x: 0.04, y: 0.74, w: 0.2 },
];

export function App() {
  const [o, setOptions] = useState(initial);
  const [view, setView] = useState({ w: innerWidth, h: innerHeight });
  const [pins, setPins] = useState<Pin[]>([]);
  const [tucked, setTucked] = useState<ReadonlySet<string>>(new Set());
  const [safe, setSafe] = useState(false);
  const [quitting, setQuitting] = useState(false);
  const [running, setRunning] = useState(true);
  const [icon, setIcon] = useState<Rect | null>(null);
  const [win, setWin] = useState<"" | "open" | "news">("");
  const [shooting, setShooting] = useState(false);
  const [open, setOpen] = useState<{ key: boolean; x: number; y: number } | null>(null);
  const [closing, setClosing] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  const reopened = useRef(0);

  const set = (next: Partial<Options>) => {
    setOptions((was) => {
      const all = { ...was, ...next };
      const url = new URLSearchParams(location.search);
      for (const [key, value] of Object.entries(all))
        if (value === DEFAULTS[key as keyof Options]) url.delete(key);
        else url.set(key, String(value));
      history.replaceState(null, "", `?${url}`);
      return all;
    });
  };

  useEffect(() => {
    document.documentElement.dataset.theme = o.theme;
    document.documentElement.lang = o.lang === "zh" ? "zh-CN" : "en";
  }, [o.theme, o.lang]);
  useEffect(() => {
    const list = o.pins === "none" ? [] : o.pins === "many" ? MANY : PINS;
    setPins(o.screen === "dual" ? list.map((p) => (p.x < 0.5 ? { ...p, monitor: "2", x: p.x + 0.3 } : p)) : list);
    setTucked(new Set(o.pins === "tucked" ? list.map((p) => p.id) : []));
  }, [o.pins, o.screen]);
  useEffect(() => setSafe(o.safe === "on"), [o.safe]);
  useEffect(() => setQuitting(o.quitting === "yes"), [o.quitting]);
  useEffect(() => {
    const on = () => setView({ w: innerWidth, h: innerHeight });
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);

  // 显示器，物理像素。单台时正好是浏览器视口的大小，看到的就是真实大小。
  const { monitors, zooms, origins } = useMemo(() => {
    if (o.screen === "dual") {
      const list: Monitor[] = [
        { id: "2", rect: { x: 0, y: 0, w: 2560, h: 1440 }, scale: 1.5 },
        { id: "1", rect: { x: 2560, y: 220, w: 1920, h: 1080 }, scale: 1 },
      ];
      const f = Math.min((view.w - 48) / 4480, (view.h - 48) / 1440);
      const ox = (view.w - 4480 * f) / 2;
      const oy = (view.h - 1440 * f) / 2;
      return {
        monitors: list,
        zooms: list.map((m) => m.scale * f),
        origins: list.map((m) => ({ x: (ox + m.rect.x * f) / (m.scale * f), y: (oy + m.rect.y * f) / (m.scale * f) })),
      };
    }
    const [w, h, scale] = o.screen === "960x540" ? [960, 540, 2] : [view.w, view.h, 1];
    return {
      monitors: [{ id: "1", rect: { x: 0, y: 0, w: w * scale, h: h * scale }, scale }] as Monitor[],
      zooms: [1],
      origins: [{ x: (view.w - w) / 2, y: (view.h - h) / 2 }],
    };
  }, [o.screen, view]);

  const main = monitors[monitors.length - 1];
  const css = { x: 0, y: 0, w: main.rect.w / main.scale, h: main.rect.h / main.scale };
  const work: Rect =
    o.bar === "bottom" ? { ...css, h: css.h - BAR }
    : o.bar === "top" ? { ...css, y: BAR, h: css.h - BAR }
    : o.bar === "left" ? { ...css, x: BAR, w: css.w - BAR }
    : { ...css, w: css.w - BAR };

  const state: TrayState | null = icon && {
    monitors,
    bar: {
      monitor: main.id,
      side: o.bar,
      icon: {
        x: main.rect.x + icon.x * main.scale,
        y: main.rect.y + icon.y * main.scale,
        w: icon.w * main.scale,
        h: icon.h * main.scale,
      },
    },
    pins, tucked, safe, quitting,
    clip: o.clip === "image" ? { art: "a26", ratio: 520 / 327 } : null,
    news: o.news,
    keys: KEYS[o.keys],
  };
  const blank: TrayState = {
    monitors, bar: { monitor: main.id, side: o.bar, icon: { x: 0, y: 0, w: 0, h: 0 } }, pins, tucked, safe, quitting,
    clip: null, news: o.news, keys: {},
  };

  const close = () => {
    setClosing(true);
    window.setTimeout(() => {
      setOpen(null);
      setClosing(false);
    }, 90);
    reopened.current = performance.now();
  };
  // 点在菜单外、切走窗口都关掉；点击照样落到它点的地方。
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest(".tm, .nm, .rv")) close();
    };
    addEventListener("pointerdown", away, true);
    const blur = () => !query.has("stay") && close();
    addEventListener("blur", blur);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("blur", blur);
    };
  }, [open !== null]);

  useLayoutEffect(() => {
    const el = holder.current?.querySelector<HTMLElement>(".tm, .nm");
    setSize(open && el ? { w: el.offsetWidth, h: el.offsetHeight } : null);
  }, [open, o.menu, o.news, o.lang, o.pins, quitting]);

  const onIcon = (how: "left" | "right" | "key") => {
    if (how === "left") return setWin("open");
    // 菜单开着时再按一次右键：按下的那一下已经关掉它，不再打开。
    if (how === "right" && performance.now() - reopened.current < 400) return;
    setOpen({ key: how === "key", x: 0, y: 0 });
  };

  const act = (action: Action) => {
    if (action === "seal") return setSafe((v) => !v);
    close();
    window.setTimeout(() => {
      if (action === "open" || action === "news") setWin(action);
      if (action === "capture") setShooting(true);
      if (action === "tuck")
        setTucked((was) => (pins.length > 0 && pins.every((p) => was.has(p.id)) ? new Set() : new Set(pins.map((p) => p.id))));
      if (action === "clip" && state?.clip) {
        const r = clipSpot(state.clip.ratio, main);
        const { art, ratio } = state.clip;
        setPins((was) => [
          ...was,
          { id: `clip-${was.length}`, art, ratio, monitor: main.id, x: (r.x - main.rect.x) / main.rect.w, y: (r.y - main.rect.y) / main.rect.h, w: r.w / main.rect.w },
        ]);
      }
      if (action === "quit") {
        setWin("");
        setRunning(false);
      }
    }, 100);
  };

  const place = state && open && size ? placeMenu(icon!, css, work, size) : null;
  const shell: Shell = { bar: o.bar, shell: o.shell, overflow: o.icon === "overflow", running };

  const allTucked = pins.length > 0 && pins.every((p) => tucked.has(p.id));
  const k = KEYS[o.keys];
  const nowItems: NativeItem[] = [
    { id: "open", label: "打开 Kinshoko" },
    { id: "capture", label: "截图" },
    { id: "clip", label: "钉住剪贴板" },
    { id: "tuck", label: "收起 / 显示钉图" },
    "sep",
    { id: "quit", label: "退出" },
  ];
  const native: NativeItem[] = [
    { id: "quit", label: "退出" },
    "sep",
    { id: "open", label: "打开 Kinshoko" },
    ...(o.news ? [{ id: "news", label: `订阅新图 (${o.news})` }] : []),
    "sep",
    { id: "tuck", label: pins.length === 0 ? "桌面上没有钉图" : allTucked ? "显示钉图" : "收起钉图", keys: k.tuck, disabled: pins.length === 0 },
    { id: "clip", label: o.clip === "image" ? "钉住剪贴板" : "剪贴板没有图片", keys: k.clip, disabled: o.clip !== "image" },
    { id: "capture", label: "截图", keys: k.capture },
  ];
  // 原生菜单从指针处弹出，左下角对着指针（tray-icon 0.25.1 用 TPM_BOTTOMALIGN | TPM_LEFTALIGN），放不下时系统平移或翻边。
  const nativeAt = icon && size && {
    x: Math.min(icon.x + icon.w / 2, css.w - size.w - 2),
    y: icon.y + icon.h / 2 - size.h < 0 ? icon.y + icon.h / 2 : icon.y + icon.h / 2 - size.h,
  };
  const items = o.menu === "now" ? nowItems : o.bar === "top" ? [...native].reverse() : native;

  // 截图脚本用：?open 直接打开，?open=key 按键盘打开，?peek= 停在某一项的预演上。
  const ready = icon !== null;
  useEffect(() => {
    if (ready && query.has("open")) setOpen({ key: query.get("open") === "key", x: 0, y: 0 });
  }, [ready]);

  return (
    <div className="stage" data-framed={o.screen !== "fill" || undefined}>
      {monitors.map((m, i) => (
        <Screen
          key={m.id}
          monitor={m}
          main={m === main}
          state={state ?? blank}
          shell={shell}
          zoom={zooms[i]}
          origin={origins[i]}
          paint={o.paint === "yes"}
          onIcon={onIcon}
          onIconRect={setIcon}
          appWindow={m === main && win && <AppWindow theme={o.theme} news={win === "news"} close={() => setWin("")} />}
        >
          {m === main && (
            <div ref={holder} className={closing ? "is-closing" : undefined}>
              {open && state && o.menu === "new" && (
                <TrayMenu
                  state={state}
                  place={place}
                  lang={o.lang}
                  byKeyboard={open.key}
                  act={act}
                  close={close}
                  forcePeek={query.get("peek") as Peek | null}
                />
              )}
              {open && o.menu !== "new" && (
                <NativeMenu items={items} x={nativeAt ? nativeAt.x : 0} y={nativeAt ? nativeAt.y : 0} act={(id) => act(id as Action)} />
              )}
              {open && o.menu !== "new" && <span className="nm-note">仿画，不是真截图</span>}
            </div>
          )}
          {m === main && shooting && <Shooting done={() => setShooting(false)} />}
        </Screen>
      ))}
      {query.get("review") !== "0" && <Review o={o} set={set} running={running} restart={() => setRunning(true)} />}
    </div>
  );
}

/** 点“截图”之后：屏幕压暗、拉框。只做个样子，松手就结束。 */
function Shooting({ done }: { done: () => void }) {
  const [box, setBox] = useState<Rect | null>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && done();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [done]);
  return (
    <div
      className="shooting"
      data-box={box ? "" : undefined}
      onPointerDown={(e) => {
        from.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const a = from.current;
        if (!a) return;
        const [x, y] = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
        setBox({ x: Math.min(a.x, x), y: Math.min(a.y, y), w: Math.abs(x - a.x), h: Math.abs(y - a.y) });
      }}
      onPointerUp={done}
      onContextMenu={(e) => {
        e.preventDefault();
        done();
      }}
    >
      {box && <i style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
    </div>
  );
}

export { MENU_W };
