import { tokenMs } from "../motion";
import { reducedNow } from "../reducedMotion";
import { easeLength, pageTarget, scrollForDrag, thumbLength, thumbOffset } from "./geometry";
import { barMode, subscribeBarMode } from "./probe";

/**
 * 所有滚动区共用的一个 rAF 循环与一个 ResizeObserver（design/ui-system/scroll-area.md）。
 * 循环只读视口的 scrollTop 与尺寸，只写滑块的高度与 transform；没有区域在动时停下。
 * 滚动本身仍是原生的：滚轮、触控板、键盘、查找都不经过这里。
 */
export const SCROLLBAR_TIMING = {
  /** “滚动时显示”下，最后一次滚动、悬停或拖动之后，滑块再停留多久才淡出（淡出本身用 --t）。 */
  idle: 800,
} as const;

/** 轨道两端各让出的距离（px），与 scroll-area.css 的 --k-bar-end 一致。 */
const TRACK_END = 3;
/** 按行滚动的滚轮一行多少像素：正文的行高（base.css 的 line-height）。 */
const LINE = 20;

type Paging = { from: number; to: number; start: number; duration: number };

/** 分组长列表的位置气泡：拖动时写出滑块中点旁那一行所在的组（design/ui-system/scroll-area.md）。 */
type Bubble = { el: HTMLElement; text: (clientY: number) => string | null };

type Area = {
  frame: HTMLElement;
  viewport: HTMLElement;
  bar: HTMLElement;
  thumb: HTMLElement;
  beforeScroll?: () => void;
  bubble?: Bubble;
  length: number | null;
  easing: boolean;
  written: string;
  dirty: boolean;
  /** 视口的 overflow 可能变了，下一帧要重读计算样式。只是滚动时不读：每帧读会强制重算样式。 */
  restyled: boolean;
  /** 视口此刻被设成不滚（overflow: hidden / clip）。 */
  clipped: boolean;
  paging: Paging | null;
  hover: boolean;
  dragging: boolean;
  idleTimer: number;
  mutations: MutationObserver;
};

const areas = new Map<Element, Area>();
let frame = 0;
let last = 0;
let resizes: ResizeObserver | null = null;
let stopMode: (() => void) | null = null;

/** ease-out 三次曲线：翻页的滚动先快后慢地停下。 */
const easeOut = (t: number) => 1 - (1 - t) ** 3;

function wake() {
  if (frame) return;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

function tick(now: number) {
  frame = 0;
  const dt = Math.min(Math.max((now - last) / 1000, 0), 0.25);
  last = now;
  let again = false;
  for (const area of areas.values()) {
    if (area.dirty || area.paging || area.easing) again = step(area, now, dt) || again;
  }
  if (again) frame = requestAnimationFrame(tick);
}

/** 读一次视口、写一次滑块；还要下一帧时返回 true。 */
function step(area: Area, now: number, dt: number): boolean {
  const { viewport, frame: root, thumb } = area;
  area.dirty = false;
  let moving = false;
  if (area.paging) {
    const { from, to, start, duration } = area.paging;
    const t = duration > 0 ? Math.min((now - start) / duration, 1) : 1;
    viewport.scrollTop = from + (to - from) * easeOut(t);
    if (t >= 1) area.paging = null;
    else moving = true;
  }
  const client = viewport.clientHeight;
  const content = viewport.scrollHeight;
  const track = Math.max(client - 2 * TRACK_END, 0);
  // 视口此刻被设成不滚（对话框高度过渡中的 overflow: hidden）时不挂滑块。
  if (area.restyled) {
    area.restyled = false;
    area.clipped = /^(?:hidden|clip)$/.test(getComputedStyle(viewport).overflowY);
  }
  const overflow = !area.clipped && content > client + 1;
  toggle(root, "overflow", overflow);
  // 不溢出时命中区整个拿掉，指针离开的事件可能等不到。
  if (!overflow && area.hover) {
    area.hover = false;
    toggle(root, "hover", false);
  }
  const target = thumbLength({ client, content, track });
  const length = area.length === null || reducedNow() || !overflow ? target : easeLength(area.length, target, dt);
  area.length = length;
  area.easing = length !== target;
  const offset = thumbOffset({ scroll: viewport.scrollTop, client, content, track, length });
  if (area.dragging && area.bubble) showBubble(area, area.bubble, TRACK_END + offset + length / 2);
  const written = `${length.toFixed(2)}|${offset.toFixed(2)}`;
  if (written !== area.written) {
    area.written = written;
    thumb.style.height = `${length}px`;
    thumb.style.transform = `translateY(${offset}px)`;
  }
  return moving || area.easing;
}

/** 气泡竖着居中在滑块中点（命中区里的 `centre`），写上那一行所在的组；没有组名时藏起。 */
function showBubble(area: Area, bubble: Bubble, centre: number) {
  const text = bubble.text(area.bar.getBoundingClientRect().top + centre);
  toggle(area.frame, "bubble", text !== null);
  if (text === null) return;
  if (bubble.el.textContent !== text) bubble.el.textContent = text;
  bubble.el.style.transform = `translateY(${centre}px)`;
}

function toggle(el: HTMLElement, key: string, on: boolean) {
  if (on) {
    if (el.dataset[key] === undefined) el.dataset[key] = "";
  } else if (el.dataset[key] !== undefined) delete el.dataset[key];
}

/** “滚动时显示”下亮起滑块，停下 idle 毫秒后熄灭（悬停或拖动时不熄）。 */
function activate(area: Area) {
  toggle(area.frame, "active", true);
  clearTimeout(area.idleTimer);
  area.idleTimer = window.setTimeout(() => {
    if (!area.hover && !area.dragging) toggle(area.frame, "active", false);
  }, SCROLLBAR_TIMING.idle);
}

function applyMode() {
  const mode = barMode();
  for (const area of areas.values()) area.frame.dataset.bar = mode;
}

function onResize(entries: ResizeObserverEntry[]) {
  for (const entry of entries) {
    const area = areas.get(entry.target) ?? areas.get(entry.target.parentElement as Element);
    if (area) {
      area.dirty = true;
      // 尺寸变了常伴着祖先的类名或样式改动，overflow 也可能跟着变。
      if (entry.target === area.viewport) area.restyled = true;
    }
  }
  wake();
}

/** 把滑块挂到一个滚动区上；返回卸下的函数。 */
export function attachScrollbar(parts: {
  frame: HTMLElement;
  viewport: HTMLElement;
  bar: HTMLElement;
  thumb: HTMLElement;
  beforeScroll?: () => void;
  bubble?: Bubble;
}): () => void {
  resizes ??= new ResizeObserver(onResize);
  if (areas.size === 0) stopMode = subscribeBarMode(applyMode);
  const { viewport, bar, thumb } = parts;
  const area: Area = {
    ...parts,
    length: null,
    easing: false,
    written: "",
    dirty: true,
    restyled: true,
    clipped: false,
    paging: null,
    hover: false,
    dragging: false,
    idleTimer: 0,
    mutations: new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") area.restyled = true;
        for (const node of record.addedNodes) if (node instanceof Element) resizes?.observe(node);
        for (const node of record.removedNodes) if (node instanceof Element) resizes?.unobserve(node);
      }
      area.dirty = true;
      wake();
    }),
  };
  areas.set(viewport, area);
  parts.frame.dataset.bar = barMode();
  resizes.observe(viewport);
  for (const child of viewport.children) resizes.observe(child);
  // 视口自己的属性变了（DialogHeight 过渡结束时换回 overflow，尺寸不变）也要重量。
  area.mutations.observe(viewport, {
    childList: true,
    attributes: true,
    attributeFilter: ["class", "style", "data-moving"],
  });

  const onScroll = () => {
    area.dirty = true;
    activate(area);
    wake();
  };
  const onEnter = () => {
    area.hover = true;
    toggle(area.frame, "hover", true);
    activate(area);
  };
  const onLeave = () => {
    area.hover = false;
    toggle(area.frame, "hover", false);
    activate(area);
  };
  // 命中区是视口的兄弟，滚轮不会自己落到视口上：换算成像素转给视口。
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    area.beforeScroll?.();
    area.paging = null;
    const unit = event.deltaMode === 2 ? viewport.clientHeight : event.deltaMode === 1 ? LINE : 1;
    viewport.scrollTop += event.deltaY * unit;
    viewport.scrollLeft += event.deltaX * unit;
  };
  // 不抢焦点：组合框的输入框、菜单的当前行在按住滑块时保持原样。
  const keepFocus = (event: MouseEvent) => event.preventDefault();
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    area.beforeScroll?.();
    area.paging = null;
    if (event.target === thumb) startDrag(area, event);
    else page(area, event);
  };

  viewport.addEventListener("scroll", onScroll, { passive: true });
  bar.addEventListener("pointerenter", onEnter);
  bar.addEventListener("pointerleave", onLeave);
  bar.addEventListener("pointerdown", onDown);
  bar.addEventListener("mousedown", keepFocus);
  bar.addEventListener("wheel", onWheel, { passive: false });
  wake();

  return () => {
    viewport.removeEventListener("scroll", onScroll);
    bar.removeEventListener("pointerenter", onEnter);
    bar.removeEventListener("pointerleave", onLeave);
    bar.removeEventListener("pointerdown", onDown);
    bar.removeEventListener("mousedown", keepFocus);
    bar.removeEventListener("wheel", onWheel);
    clearTimeout(area.idleTimer);
    area.mutations.disconnect();
    resizes?.unobserve(viewport);
    for (const child of viewport.children) resizes?.unobserve(child);
    areas.delete(viewport);
    if (areas.size === 0) {
      stopMode?.();
      stopMode = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}

function startDrag(area: Area, event: PointerEvent) {
  const { viewport, thumb, frame: root } = area;
  const from = viewport.scrollTop;
  const startY = event.clientY;
  area.dragging = true;
  area.dirty = true;
  wake();
  toggle(root, "drag", true);
  thumb.setPointerCapture(event.pointerId);
  const move = (e: PointerEvent) => {
    const client = viewport.clientHeight;
    const content = viewport.scrollHeight;
    const track = Math.max(client - 2 * TRACK_END, 0);
    const length = area.length ?? thumbLength({ client, content, track });
    viewport.scrollTop = scrollForDrag({ from, delta: e.clientY - startY, client, content, track, length });
    area.dirty = true;
    wake();
  };
  const end = () => {
    area.dragging = false;
    toggle(root, "drag", false);
    toggle(root, "bubble", false);
    activate(area);
    thumb.removeEventListener("pointermove", move);
    thumb.removeEventListener("pointerup", end);
    thumb.removeEventListener("pointercancel", end);
  };
  thumb.addEventListener("pointermove", move);
  thumb.addEventListener("pointerup", end);
  thumb.addEventListener("pointercancel", end);
}

/** 点在滑块上方向上翻一页，下方向下翻一页；减弱动效时直接到位。 */
function page(area: Area, event: PointerEvent) {
  const { viewport, thumb } = area;
  const box = thumb.getBoundingClientRect();
  const direction = event.clientY < box.top ? -1 : 1;
  const from = viewport.scrollTop;
  const to = pageTarget({ scroll: from, client: viewport.clientHeight, content: viewport.scrollHeight, direction });
  const duration = reducedNow() ? 0 : tokenMs("--t-slow");
  if (duration <= 0) {
    viewport.scrollTop = to;
    return;
  }
  area.paging = { from, to, start: performance.now(), duration };
  wake();
}
