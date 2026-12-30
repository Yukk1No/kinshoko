import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useDevicePixelRatio } from "../ui/devicePixelRatio";
import { useNight } from "../ui/nightTheme";
import { reducedNow } from "../ui/reducedMotion";
import type { ColorSearch } from "./colorSearch";
import { addColor, dropColor, paintColor } from "./colorSearch";
import { above, below } from "./mark";
import { useColorName } from "./names";
import { clamp } from "./oklab";
import { paperOf } from "./paper";
import {
  colorAt,
  type Drawing,
  drawing,
  nudged,
  type Peek,
  place,
  type Role,
  type RulerLayout,
  tipLeft,
  toleranceAt,
  wetness,
} from "./rulerLayout";
import { compose, type Counts, inks, type Sheet, spectrum, type Strip, washScale } from "./wash";

/** 宽度停下来这么久才重画两张色谱；拖动窗口边时把画好的那幅拉宽或压窄。 */
const SETTLE = 150;
/** 颜料冲淡或回来、墨横从左写到右各要多久。 */
const WET = 180;
const WRITE = 260;
/** 按住一块挪开这么多才算改颜色，不然只是选中它。 */
const SLIP = 4;

type Parts = { hue: RefObject<HTMLDivElement | null>; grey: RefObject<HTMLDivElement | null> };

const strip = (host: HTMLElement, name: string): Strip => {
  const el = host.querySelector<HTMLElement>(`:scope > .${name}`)!;
  return [el.offsetTop, el.offsetHeight];
};

/** 量出两条尺和各笔的位置；还没排版时是 null。 */
function useRulerLayout({ hue, grey }: Parts): RulerLayout | null {
  const [layout, setLayout] = useState<RulerLayout | null>(null);
  useLayoutEffect(() => {
    const h = hue.current!;
    const g = grey.current!;
    const measure = () => {
      if (!h.clientWidth || !g.clientWidth) return;
      const next: RulerLayout = {
        hue: {
          width: h.clientWidth,
          height: h.clientHeight,
          ridge: strip(h, "ridge"),
          vivid: strip(h, "vivid"),
          muted: strip(h, "muted"),
        },
        grey: { width: g.clientWidth, height: g.clientHeight, ridge: strip(g, "ridge"), steps: strip(g, "steps") },
      };
      setLayout((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    measure();
    let timer = 0;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, SETTLE);
    });
    observer.observe(h);
    observer.observe(g);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [hue, grey]);
  return layout;
}

/** 两张色谱与上面的记号。颜料冲淡、墨横写出来都在这里一帧帧画，不经过 React。 */
function useRulerPaint(
  parts: Parts,
  layout: RulerLayout | null,
  drawn: Drawing | null,
  counts: Counts,
  { goal, writing }: { goal: number; writing: string },
) {
  const night = useNight();
  const scale = washScale(useDevicePixelRatio());
  const now = useRef({ wet: goal, grow: 1, written: "" });
  const frame = useRef(0);
  useLayoutEffect(() => {
    const hue = parts.hue.current;
    const grey = parts.grey.current;
    if (!layout || !drawn || !hue || !grey) return;
    const canvases = [hue, grey].map((host) => [...host.querySelectorAll<HTMLCanvasElement>(":scope > canvas")]);
    if (!canvases[0][0].getContext("2d")) return;
    const ground = { night, paper: paperOf(hue), scale };
    const sheets: Sheet[] = [
      spectrum(layout.hue.width, layout.hue.height, layout.hue, counts, ground),
      inks(layout.grey.width, layout.grey.height, layout.grey, counts, ground),
    ];
    const state = now.current;
    const lay = () => {
      [layout.hue, layout.grey].forEach(({ width, height }, i) => {
        const side = i === 0 ? drawn.hue : drawn.grey;
        const [wash, mark] = canvases[i];
        const e = { ...side, sheet: sheets[i], night, scale, grow: state.grow };
        compose(wash, sheets[i], side.ridges, state.wet, scale, (c) => below(c, e));
        above(mark, width, height, e);
      });
    };
    // 换了一种来微调，墨横从左到右写一遍；拖着的时候不重写
    const ink = writing && `${writing}/${night}`;
    const write = ink !== state.written && ink !== "";
    state.written = ink;
    if (reducedNow() || (!write && state.grow === 1 && Math.abs(goal - state.wet) < 0.01)) {
      state.wet = goal;
      state.grow = 1;
      lay();
      return;
    }
    const from = { wet: state.wet, grow: write ? 0 : state.grow, at: performance.now() };
    state.grow = from.grow;
    lay();
    const step = (at: number) => {
      const eased = (ms: number) => 1 - (1 - clamp((at - from.at) / ms, 0, 1)) ** 3;
      state.wet = from.wet + (goal - from.wet) * eased(WET);
      state.grow = from.grow + (1 - from.grow) * eased(WRITE);
      lay();
      if (at - from.at < WRITE) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [parts, layout, drawn, counts, goal, writing, night, scale]);
}

export type PeekTip = {
  hex: string;
  name: string;
  /** 单独找有几张；还没数出来时是 null。 */
  alone: number | null;
  /** 和已经在找的几种一起还剩几张；只找这一种时不写。 */
  left?: { text: string; none: boolean } | null;
};

type Drag = { kind: "tolerance"; role: Role; index: number; mid: number } | { kind: "color"; index: number };

/**
 * 找颜色的尺：远山是每种颜色有多少图，山下鲜艳一笔、灰调一笔，右边墨分十色。点空处加一种，拖一块改颜色，
 * 拖一块的边改找多宽；方向键一点点挪，Delete 去掉。`onChange` 的第二个参数在拖着的时候是 false。
 */
export function Ruler({
  search,
  onChange,
  peek,
  onPeek,
  onPulling,
  counts,
  tip,
}: {
  search: ColorSearch;
  /** 返回 false 时没有收下（已经满了）。 */
  onChange: (next: ColorSearch | null, settled: boolean) => void;
  peek: Peek | null;
  onPeek: (peek: Peek | null) => void;
  onPulling: (pulling: boolean) => void;
  counts: Counts;
  /** 预告的纸条，写在指针底下那一种旁边。 */
  tip: ((peek: Peek) => ReactNode) | null;
}) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const root = useRef<HTMLDivElement>(null);
  const hue = useRef<HTMLDivElement>(null);
  const grey = useRef<HTMLDivElement>(null);
  const [parts] = useState<Parts>(() => ({ hue, grey }));
  const layout = useRulerLayout(parts);
  const [pulling, setPulling] = useState(false);
  const drawn = useMemo(
    () => (layout ? drawing(layout, search, peek, pulling) : null),
    [layout, search, peek, pulling],
  );
  useRulerPaint(parts, layout, drawn, counts, {
    goal: wetness(search.list.length, peek !== null, pulling),
    writing: search.list.length ? `${search.cur}/${search.list.length}` : "",
  });

  const drag = useRef<(Drag & { from: [number, number]; moved: boolean }) | null>(null);
  const live = useRef(search);
  live.current = search;
  const change = (next: ColorSearch, settled: boolean) => {
    live.current = next;
    onChange(next, settled);
  };

  /** 指针在哪条尺上、离它的左上角多远。离开了两条尺时按抓住的那一条算。 */
  const spot = (event: PointerEvent, fallback?: Role) => {
    const inside = (el: HTMLElement) => {
      const box = el.getBoundingClientRect();
      const hit =
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom;
      return { hit, x: event.clientX - box.left, y: event.clientY - box.top };
    };
    const at = { hue: inside(hue.current!), grey: inside(grey.current!) };
    const role: Role | undefined = at.hue.hit ? "hue" : at.grey.hit ? "grey" : fallback;
    return role && { role, x: at[role].x, y: at[role].y };
  };
  const frameOf = (event: PointerEvent) => {
    const target = event.target as HTMLElement;
    const frame = target.closest<HTMLElement>(".frame");
    if (!frame) return null;
    const side = target.matches(".is-l") ? (-1 as const) : target.matches(".is-r") ? (1 as const) : (0 as const);
    return { index: Number(frame.dataset.i), side, mid: frame.offsetLeft + frame.offsetWidth / 2 };
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!layout) return;
    const held = drag.current;
    const now = live.current;
    if (!held) {
      const over = frameOf(event);
      if (over) return onPeek({ hex: now.list[over.index].hex, own: over.index, side: over.side });
      const at = spot(event);
      return onPeek(at ? { hex: colorAt(layout, at.role, at.x, at.y), own: -1, side: 0 } : null);
    }
    if (held.kind === "tolerance") {
      const box = (held.role === "hue" ? hue : grey).current!.getBoundingClientRect();
      const tolerance = toleranceAt(layout, now.list[held.index].hex, event.clientX - box.left, held.mid);
      if (tolerance !== now.tolerance) change({ ...now, tolerance }, false);
      return;
    }
    if (!held.moved && Math.hypot(event.clientX - held.from[0], event.clientY - held.from[1]) < SLIP) return;
    held.moved = true;
    const at = spot(event, place(layout, now.list[held.index].hex, now.tolerance).role)!;
    const next = paintColor(now, held.index, colorAt(layout, at.role, at.x, at.y));
    if (next === now) return;
    change(next, false);
    onPeek({ hex: next.list[held.index].hex, own: held.index, side: 0 });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !layout) return;
    const from: [number, number] = [event.clientX, event.clientY];
    const over = frameOf(event);
    const now = live.current;
    if (over?.side) {
      const { hex } = now.list[over.index];
      drag.current = {
        kind: "tolerance",
        role: place(layout, hex, now.tolerance).role,
        index: over.index,
        mid: over.mid,
        from,
        moved: true,
      };
      if (over.index !== now.cur) change({ ...now, cur: over.index }, false);
      setPulling(true);
      onPulling(true);
      onPeek({ hex, own: over.index, side: over.side });
    } else if (over) {
      // 按住一块只是选中它，挪开几像素才算改颜色
      if (over.index !== now.cur) change({ ...now, cur: over.index }, true);
      drag.current = { kind: "color", index: over.index, from, moved: false };
      onPeek({ hex: now.list[over.index].hex, own: over.index, side: 0 });
    } else {
      const at = spot(event);
      if (!at) return;
      const next = addColor(now, colorAt(layout, at.role, at.x, at.y));
      if (!next) return onChange(null, true);
      change(next, true);
      drag.current = { kind: "color", index: next.cur, from, moved: false };
      onPeek({ hex: next.list[next.cur].hex, own: next.cur, side: 0 });
    }
    root.current!.setPointerCapture(event.pointerId);
  };

  const release = () => {
    if (!drag.current) return;
    drag.current = null;
    setPulling(false);
    onPulling(false);
    onPeek(null);
    onChange(live.current, true);
  };

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    if (event.key === "Delete") {
      // 去掉的是这种颜色，不是墙上选着的图。
      event.preventDefault();
      event.stopPropagation();
      return change(dropColor(live.current, index), true);
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const now = live.current;
    change(paintColor({ ...now, cur: index }, index, nudged(now.list[index].hex, step[0], step[1])), true);
  };

  const frames = (role: Role) =>
    drawn?.frames
      .filter((frame) => frame.role === role)
      .map(({ index, left, top, width, height }, i) => {
        const { hex } = search.list[index];
        const name = nameOf(hex);
        return (
          <div
            // 色相绕过两头时同一种颜色有两块
            key={`${index}/${i}`}
            className="frame"
            data-i={index}
            data-on={index === search.cur || undefined}
            role="slider"
            tabIndex={0}
            aria-label={t("frame", { name, tolerance: t(`tolerance.${search.tolerance}`) })}
            aria-valuenow={Math.round((left + width / 2) * 10) / 10}
            aria-valuetext={name}
            style={{ left, top, width, height }}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <i className="grip is-l" />
            <i className="grip is-r" />
          </div>
        );
      });

  return (
    <div
      ref={root}
      className="ruler"
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onPointerUp={release}
      onLostPointerCapture={release}
      onPointerLeave={() => {
        if (!drag.current) onPeek(null);
      }}
    >
      <div className="lane-names" aria-hidden="true">
        <span>{t("lanes.count")}</span>
        <span>{t("lanes.vivid")}</span>
        <span>{t("lanes.muted")}</span>
      </div>
      <div className="hue" ref={hue}>
        <canvas className="wash" />
        <i className="ridge" />
        <i className="vivid" />
        <i className="muted" />
        <canvas className="mark" />
        <div className="frames">{frames("hue")}</div>
      </div>
      <div className="grey" ref={grey}>
        <canvas className="wash" />
        <i className="ridge" />
        <i className="steps" />
        <canvas className="mark" />
        <div className="frames">{frames("grey")}</div>
      </div>
      {peek && layout && tip && (
        <RulerTip peek={peek} search={search} layout={layout} parts={parts} root={root}>
          {tip(peek)}
        </RulerTip>
      )}
    </div>
  );
}

/** 预告的一张小纸条：贴着高亮的那一段，放不下就换到另一边，不伸到画上。 */
function RulerTip({
  peek,
  search,
  layout,
  parts,
  root,
  children,
}: {
  peek: Peek;
  search: ColorSearch;
  layout: RulerLayout;
  parts: Parts;
  root: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const el = useRef<HTMLDivElement>(null);
  // 张数晚一点才写上，纸条变宽时重新放一次。
  useLayoutEffect(() => {
    const note = el.current!;
    const lay = () => {
      const p = place(layout, peek.hex, search.tolerance);
      const host = parts[p.role].current;
      if (!host || !root.current) return;
      note.style.left = `${tipLeft(p, host.clientWidth, host.offsetLeft, note.offsetWidth, root.current.clientWidth)}px`;
    };
    lay();
    const observer = new ResizeObserver(lay);
    observer.observe(note);
    return () => observer.disconnect();
  }, [peek, search, layout, parts, root]);
  return (
    <div className="ruler-tip" role="status" ref={el}>
      {children}
    </div>
  );
}
