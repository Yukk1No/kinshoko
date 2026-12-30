import { tokenMs } from "../motion";
import { reducedNow } from "../reducedMotion";
import { easeLength, pageTarget, scrollForDrag, thumbLength, thumbOffset } from "./geometry";
import { barMode, subscribeBarMode } from "./probe";

/**
 * 所有滚动区共用的一个 rAF 循环与一个 ResizeObserver（design/ui-system/scroll-area.md）。
 * 滑块的位置交给跟着视口滚动的时间线（ScrollTimeline）：合成器每帧移动它，滚动时这里不读不写，样式也不用重算。
 * 循环只在尺寸、内容或规则变了时量一次视口，写滑块的长度与能走的路；翻页、拖动时的气泡、长度缓动也走它。
 * 没有区域在动时停下。滚动本身仍是原生的：滚轮、触控板、键盘、查找都不经过这里。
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
  /** 滑块上跟着视口滚动的动画：从 0 走到“轨道 − 长度”。 */
  motion: Animation;
  path: KeyframeEffect;
  length: number | null;
  easing: boolean;
  written: string;
  /** 命中区下端让出的距离（备注框的拖拽角），随 restyled 重读。 */
  inset: number;
  dirty: boolean;
  /** 视口的 overflow 可能变了，下一帧要重读计算样式。只是滚动时不读：每帧读会强制重算样式。 */
  restyled: boolean;
  /** 视口此刻被设成不滚（overflow: hidden / clip）。 */
  clipped: boolean;
  paging: Paging | null;
  hover: boolean;
  endDrag?: () => void;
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
  // 视口此刻被设成不滚（对话框高度过渡中的 overflow: hidden）时不挂滑块。
  if (area.restyled) {
    area.restyled = false;
    area.clipped = /^(?:hidden|clip)$/.test(getComputedStyle(viewport).overflowY);
    area.inset = Number.parseFloat(getComputedStyle(area.bar).bottom) || 0;
  }
  const client = viewport.clientHeight;
  const content = viewport.scrollHeight;
  const track = trackOf(area, client);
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
  if (area.endDrag && area.bubble) {
    const offset = thumbOffset({ scroll: viewport.scrollTop, client, content, track, length });
    showBubble(area, area.bubble, TRACK_END + offset + length / 2);
  }
  const written = `${length.toFixed(2)}|${track.toFixed(2)}`;
  if (written !== area.written) {
    area.written = written;
    thumb.style.height = `${length}px`;
    area.path.setKeyframes(travel(Math.max(track - length, 0)));
  }
  return moving || area.easing;
}

/** 轨道：命中区的高减去下端让出的距离，两端再各让 TRACK_END。 */
function trackOf(area: Area, client: number) {
  return Math.max(client - area.inset - 2 * TRACK_END, 0);
}

/** 滑块从轨道顶端走到离顶端 `room` px，滚动进度从 0 到 1。 */
const travel = (room: number): Keyframe[] => [{ transform: "translateY(0px)" }, { transform: `translateY(${room}px)` }];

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
    if (!area.hover && !area.endDrag) toggle(area.frame, "active", false);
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

/** 下一帧重算滑块。视口随整块面板移动时，长度和行程也直接到位，避免逐帧改布局。 */
export function remeasureScrollbar(viewport: HTMLElement, mode?: "instant") {
  const area = areas.get(viewport);
  if (!area) return;
  if (mode === "instant") area.length = null;
  area.dirty = true;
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
  // 时间线跟着视口的竖向滚动：进度 = scrollTop ÷ (scrollHeight − clientHeight)，正是 thumbOffset 的比例。
  const motion = thumb.animate(travel(0), {
    timeline: new ScrollTimeline({ source: viewport, axis: "block" }),
    fill: "both",
  });
  const area: Area = {
    ...parts,
    motion,
    path: motion.effect as KeyframeEffect,
    length: null,
    easing: false,
    written: "",
    inset: 0,
    dirty: true,
    restyled: true,
    clipped: false,
    paging: null,
    hover: false,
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

  // 滑块跟着时间线走，滚动时不用量：只亮起滑块；拖动时气泡要跟着改字。
  const onScroll = () => {
    activate(area);
    if (!area.endDrag || !area.bubble) return;
    area.dirty = true;
    wake();
  };
  // 停下时重量一次，内容在滚动中变了也能跟上；打字让 textarea 变高时 ResizeObserver 看不到，也要重量。
  const remeasure = () => {
    area.dirty = true;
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
    if (event.button !== 0 || area.endDrag) return;
    event.preventDefault();
    area.beforeScroll?.();
    area.paging = null;
    if (event.target === thumb) startDrag(area, event);
    else page(area, event);
  };

  viewport.addEventListener("scroll", onScroll, { passive: true });
  viewport.addEventListener("scrollend", remeasure);
  viewport.addEventListener("input", remeasure);
  bar.addEventListener("pointerenter", onEnter);
  bar.addEventListener("pointerleave", onLeave);
  bar.addEventListener("pointerdown", onDown);
  bar.addEventListener("mousedown", keepFocus);
  bar.addEventListener("wheel", onWheel, { passive: false });
  wake();

  return () => {
    viewport.removeEventListener("scroll", onScroll);
    viewport.removeEventListener("scrollend", remeasure);
    viewport.removeEventListener("input", remeasure);
    area.motion.cancel();
    bar.removeEventListener("pointerenter", onEnter);
    bar.removeEventListener("pointerleave", onLeave);
    bar.removeEventListener("pointerdown", onDown);
    bar.removeEventListener("mousedown", keepFocus);
    bar.removeEventListener("wheel", onWheel);
    area.endDrag?.();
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
  const { pointerId } = event;
  thumb.setPointerCapture(pointerId);
  const events = new AbortController();
  const options = { signal: events.signal };
  area.dirty = true;
  wake();
  toggle(root, "drag", true);
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    const client = viewport.clientHeight;
    const content = viewport.scrollHeight;
    const track = trackOf(area, client);
    const length = area.length ?? thumbLength({ client, content, track });
    viewport.scrollTop = scrollForDrag({ from, delta: e.clientY - startY, client, content, track, length });
    area.dirty = true;
    wake();
  };
  const end = (e?: PointerEvent) => {
    if (events.signal.aborted || (e && e.pointerId !== pointerId)) return;
    events.abort();
    area.endDrag = undefined;
    toggle(root, "drag", false);
    toggle(root, "bubble", false);
    if (e) activate(area);
    else if (thumb.hasPointerCapture(pointerId)) thumb.releasePointerCapture(pointerId);
  };
  area.endDrag = end;
  thumb.addEventListener("pointermove", move, options);
  thumb.addEventListener("pointerup", end, options);
  thumb.addEventListener("pointercancel", end, options);
  thumb.addEventListener("lostpointercapture", end, options);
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
