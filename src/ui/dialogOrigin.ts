// #448: remember the last trigger per window. Only DialogShell portal refs consume it.
import { animateSafe, motionTiming, tokenMs } from "./motion";

const RECENT_MS = 1000;
const CONTROL =
  'button, a[href], [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"], [role="option"]';
const MENU = '[role="menu"]';

type Point = { x: number; y: number };
type Source = { el: Element; point: Point; at: number; inMenu: boolean };

const centre = (el: Element): Point | null => {
  if (!el.isConnected) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

// The popup is always centred. Let CSS resolve its changing dimensions, even during an opening scale.
function aim(el: HTMLElement, source: Source) {
  source.point = centre(source.el) ?? source.point;
  const { x, y } = source.point;
  el.style.transformOrigin = `calc(50% + ${x}px - 50vw) calc(50% + ${y}px - 50vh)`;
}

// Conditional mounts skip Base UI's starting/ending styles. Match the two CSS transitions.
function play(el: HTMLElement, backdrop: HTMLElement | null, exit = false) {
  const style = getComputedStyle(el.ownerDocument.documentElement);
  const trigger = !!el.dataset.kFrom;
  const closing = exit && trigger;
  const scale = motionTiming(style, trigger ? "--t-slow" : "--t-pop", closing ? "--ease" : "--spring");
  if (!scale.duration) return;
  const fade = closing ? scale : motionTiming(style, "--t-fast");
  const opacity = [{ opacity: 0 }, { opacity: 1 }];
  function playOn(target: HTMLElement, ...tracks: [Keyframe[], typeof scale][]) {
    const node = exit ? ghostOf(target) : target;
    let remaining = tracks.length;
    const remove = () => {
      if (!--remaining) node.remove();
    };
    for (const [frames, timing] of tracks)
      animateSafe(
        node,
        exit ? frames.toReversed() : frames,
        { ...timing, fill: exit ? "forwards" : "backwards" },
        exit ? remove : undefined,
      );
  }
  if (backdrop) playOn(backdrop, [opacity, { duration: tokenMs("--t", style), easing: "ease" }]);
  const zoom = [{ transform: trigger ? "scale(0.2)" : "scale(0.97)" }, { transform: "scale(1)" }];
  playOn(el, [zoom, scale], [opacity, fade]);
}

/** 卸下的弹窗或遮罩留一个不能操作、读屏读不到的副本，做完退场再拿掉。 */
function ghostOf(el: HTMLElement): HTMLElement {
  const ghost = el.cloneNode(true) as HTMLElement;
  for (const name of ["id", "role", "data-open", "aria-modal", "aria-labelledby", "aria-describedby", "tabindex"])
    ghost.removeAttribute(name);
  for (const child of ghost.querySelectorAll("[id]")) child.removeAttribute("id");
  ghost.classList.add("is-k-ghost");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.style.pointerEvents = "none";
  el.ownerDocument.body.append(ghost);
  if (el.scrollTop) ghost.scrollTop = el.scrollTop;
  return ghost;
}

const origins = new WeakMap<Document, () => Source | null>();

/** React ref cleanup runs before removal. Defer to the end of the commit to skip StrictMode ref replays. */
export function registerDialog(el: HTMLElement | null) {
  if (!el) return;
  const takeSource = origins.get(el.ownerDocument);
  if (!takeSource) return;
  // Base UI also inserts focus guards. Only inspect the popup's own portal, never the document.
  const backdrop = el.closest("[data-base-ui-portal]")?.querySelector<HTMLElement>(":scope > .k-backdrop") ?? null;
  const bare = !el.hasAttribute("data-starting-style");
  let source: Source | null = null;
  let observer: MutationObserver | undefined;
  let attached = true;
  queueMicrotask(() => {
    if (!attached || origins.get(el.ownerDocument) !== takeSource) return;
    source = takeSource();
    if (source) {
      aim(el, source);
      el.dataset.kFrom = "trigger";
      observer = new MutationObserver(() => {
        if (source && el.hasAttribute("data-ending-style")) aim(el, source);
      });
      observer.observe(el, { attributeFilter: ["data-ending-style"] });
    }
    if (bare) play(el, backdrop);
  });
  return () => {
    attached = false;
    observer?.disconnect();
    if ((!bare && !source) || el.hasAttribute("data-ending-style")) return;
    queueMicrotask(() => {
      if (el.isConnected || origins.get(el.ownerDocument) !== takeSource) return;
      if (source) aim(el, source);
      play(el, backdrop, true);
    });
  };
}

export function installDialogOrigin(win: Window = window): () => void {
  const doc = win.document;
  let pending: Source | null = null;
  let lastFocus: Element | null = null;
  const control = (e: Event) => (e.target as Element | null)?.closest?.(CONTROL);
  const onPointerDown = (e: Event) => {
    if (!control(e)) pending = null;
  };
  const onClick = (e: MouseEvent) => {
    const el = control(e);
    if (!el) return;
    const point = centre(el);
    if (!point) return;
    pending = { el, point, at: performance.now(), inMenu: el.closest(MENU) !== null };
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // 回车、空格会接着触发 click，由 click 记下；别的键（快捷键）打开的对话框不认之前点的控件。
    if (e.key !== "Enter" && e.key !== " " && e.key !== "Tab" && !e.key.startsWith("Shift")) pending = null;
  };
  const onFocusIn = (e: FocusEvent) => {
    const target = e.target as Element | null;
    if (!target || target === doc.body || target.closest(`.k-dialog, ${MENU}`)) return;
    lastFocus = target;
    // 菜单关上后焦点回到菜单按钮：之后的对话框从这个按钮长出来。
    if (pending?.inMenu) {
      const point = centre(target);
      if (point) pending = { el: target, point, at: pending.at, inMenu: false };
    }
  };

  origins.set(doc, () => {
    const p = pending;
    if (!p) return null;
    pending = null;
    const held = p.el.isConnected && lastFocus && p.el.contains(lastFocus);
    return held || performance.now() - p.at < RECENT_MS ? p : null;
  });

  const events = new (doc.defaultView ?? window).AbortController();
  const capture = { capture: true, signal: events.signal };
  doc.addEventListener("pointerdown", onPointerDown, capture);
  doc.addEventListener("click", onClick, capture);
  doc.addEventListener("keydown", onKeyDown, capture);
  doc.addEventListener("focusin", onFocusIn, capture);
  return () => {
    origins.delete(doc);
    events.abort();
  };
}
