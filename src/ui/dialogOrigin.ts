// #448: remember the last trigger per window. Only DialogShell portal refs consume it.
import { tokenMs } from "./motion";

const RECENT_MS = 1000;
const CONTROL =
  'button, a[href], [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"], [role="option"]';
const POPUP = ".k-dialog";
const MENU = '[role="menu"]';
const GHOST = "is-k-ghost";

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
  const duration = tokenMs(trigger ? "--t-slow" : "--t-pop", style);
  if (!duration) return;
  const ease = style.getPropertyValue("--ease").trim() || "ease";
  const curve = exit && trigger ? ease : style.getPropertyValue("--spring").trim() || "ease";
  const fast = trigger && exit ? duration : tokenMs("--t-fast", style);
  const base = tokenMs("--t", style);
  const animate = (node: HTMLElement, frames: Keyframe[], ms: number, easing: string) =>
    node.animate(exit ? frames.reverse() : frames, { duration: ms, easing, fill: exit ? "forwards" : "backwards" })
      .finished;
  const fade = (node: HTMLElement, ms: number, easing: string) =>
    animate(node, [{ opacity: 0 }, { opacity: 1 }], ms, easing);
  if (backdrop) {
    const dim = exit ? ghostOf(backdrop) : backdrop;
    const done = () => {
      if (exit) dim.remove();
    };
    fade(dim, base, "ease").then(done, done);
  }
  const node = exit ? ghostOf(el) : el;
  const small = trigger ? "scale(0.2)" : "scale(0.97)";
  Promise.allSettled([
    animate(node, [{ transform: small }, { transform: "scale(1)" }], duration, curve),
    fade(node, fast, ease),
  ]).then(() => {
    if (exit) node.remove();
  });
}

/** 卸下的弹窗或遮罩留一个不能操作、读屏读不到的副本，做完退场再拿掉。 */
function ghostOf(el: HTMLElement): HTMLElement {
  const ghost = el.cloneNode(true) as HTMLElement;
  for (const name of ["id", "role", "data-open", "aria-modal", "aria-labelledby", "aria-describedby", "tabindex"])
    ghost.removeAttribute(name);
  for (const child of ghost.querySelectorAll("[id]")) child.removeAttribute("id");
  ghost.classList.add(GHOST);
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
  const onPointerDown = (e: Event) => {
    const target = e.target as Element | null;
    // 点在对话框外又不是控件：不再认之前的控件。
    if (!target?.closest?.(CONTROL)) pending = null;
  };
  const onClick = (e: MouseEvent) => {
    const el = (e.target as Element | null)?.closest?.(CONTROL);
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
    if (!target || target === doc.body || target.closest(`${POPUP}, ${MENU}`)) return;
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

  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("focusin", onFocusIn, true);
  return () => {
    origins.delete(doc);
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("focusin", onFocusIn, true);
  };
}
