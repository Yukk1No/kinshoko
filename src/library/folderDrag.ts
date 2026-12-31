// 左栏文件夹拖动排顺序（#636，样子见 design/ui-system/main-window-material.md“拖动排顺序”，原型 design/prototype/main-window-material/Folders.ts）。
// 拖动用指针事件，直接改各行的 transform，不经过 React：拖着时每一帧都要动几十行，状态放进 React 会跟不上指针。
// 松手后交给 SidebarPane 调后端；目录重画之后，各行从它刚才在屏幕上的位置弹到新位置。
// 把图片从图片墙拖到文件夹上仍是浏览器的拖放，不经过这里。
import { reducedNow } from "../ui/reducedMotion";
import {
  canDropInto,
  gapAim,
  INTO_BAND,
  LAST,
  rowAt,
  sameAim,
  type DragRow,
  type DropAim,
  type FolderMove,
} from "./folderMove";
import { moveAndSettle, SETTLE, SETTLE_MS, spring, type Place } from "./folderDragMotion";
import { readRows } from "./folderDragRows";

const FOLLOW_MS = 42; // 手里那一张跟手的迟滞（指数趋近的时间常数）
const LEAN = 6; // 线两边最近的一行让开 6 px，往外每行是前一行的 0.7 倍、晚 24 ms 出发
const FALLOFF = 0.7;
const STAGGER_MS = 24;
const INTO_MS = 320; // 在一行中段停这么久算“放进去”
const START_PX = 4; // 按下后移动这么远才算开始拖
const INDENT = 16; // 每深一层缩进
const EDGE = 32; // 指针离滚动区上下边这么近时自动滚动
const SCROLL_MAX = 14; // 自动滚动每帧最多滚这么多

export type FolderDragHost = {
  /** 把文件夹移过去；成功时 resolve。 */
  move: (folderId: string, to: FolderMove) => Promise<unknown>;
};

/** 拖着的时候 <html> 上有这个属性：悬停高亮隐去，指针是抓住的手。 */
const DRAGGING = "folderDragging";

/**
 * 在文件夹行上按下：移动超过几像素才开始拖，之前松开就是普通的点击。
 * 返回停止监听的函数（组件卸载时用）。
 */
export function armFolderDrag(button: HTMLButtonElement, down: PointerEvent, host: FolderDragHost): () => void {
  if (down.button !== 0 || DRAGGING in document.documentElement.dataset) return () => {};
  const controller = new AbortController();
  const move = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < START_PX) return;
    done();
    startDrag(button, down, event, host, controller.signal);
  };
  const done = (event?: Event) => {
    if (event instanceof PointerEvent && event.pointerId !== down.pointerId) return;
    window.removeEventListener("blur", done);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", done);
    window.removeEventListener("pointercancel", done);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", done);
  window.addEventListener("pointercancel", done);
  window.addEventListener("blur", done);
  return () => {
    done();
    controller.abort();
  };
}

function startDrag(
  button: HTMLButtonElement,
  down: PointerEvent,
  first: PointerEvent,
  host: FolderDragHost,
  signal: AbortSignal,
) {
  const nav = button.closest("nav.sidebar") as HTMLElement | null;
  if (!nav) return;
  const section = nav.closest<HTMLElement>("[data-library-id]");
  const head = section?.querySelector<HTMLElement>(".lib-head-name") ?? null;
  const scroller = nav.closest<HTMLElement>(".side-scroll");
  const calm = reducedNow();
  const all = readRows(nav);
  const start = all.findIndex((row) => row.button === button);
  if (start < 0) return;
  const me = all[start];
  let end = start + 1;
  while (end < all.length && all[end].depth > me.depth) end++;
  const held = all.slice(start, end); // 拿起的文件夹与它里面展开着的
  const rest = [...all.slice(0, start), ...all.slice(end)];
  const closed = held.reduce((sum, row) => sum + row.height, 0);
  // 原位合上：后面的行上移这么多。减少动态效果时不合上。
  const shifts = rest.map((_, index) => (calm || index < start ? 0 : -closed));
  const offsets = shifts.slice();
  const aimRows: DragRow[] = rest.map((row, index) => ({ ...row, top: row.top + shifts[index] }));
  // 智能文件夹只和同层的智能文件夹排顺序（#1184）。
  const homeSiblings = all.filter((row) => row.parent === me.parent && row.smart === me.smart);
  const home = { parent: me.parent, position: homeSiblings.indexOf(me) };
  // “未归类”那一行不是落点，但线在最上面时它也跟着让一让。
  const lead = [...nav.querySelectorAll<HTMLElement>(":scope > .k-fluid > .k-fluid-row")].filter(
    (el) => !el.querySelector("button[data-folder-id]"),
  );
  const bounds = (nav.closest(".sidebar-slot") ?? scroller ?? nav).getBoundingClientRect();
  const view = scroller?.getBoundingClientRect() ?? bounds;
  const tree = (nav.querySelector(".sidebar-folders") ?? nav).getBoundingClientRect();
  const headRect = head?.getBoundingClientRect();
  // 折痕上下各留 2px，起拖时与行一起量完。
  const creases = [...nav.querySelectorAll<HTMLElement>(".sidebar-tree .sidebar-tree")]
    .filter((ul) => !ul.closest("[inert]"))
    .map((ul) => ({ ul, first: rest.length, last: -1, height: Math.max(1, ul.offsetHeight - 4) }));
  const scroll0 = scroller?.scrollTop ?? 0;
  /** 拿起以后滚了多少：各行的位置都按拿起时量的，指针换算到那时的坐标里比。 */
  const scrolled = () => (scroller?.scrollTop ?? scroll0) - scroll0;

  // 手里的那一张：行的副本，固定定位，跟着指针走，缩到 90%、挂在指针右边，指针左边的落点线与行名都露着。
  const ghost = document.createElement("div");
  ghost.className = "folder-drag-ghost";
  ghost.setAttribute("aria-hidden", "true");
  const face = button.cloneNode(true) as HTMLElement;
  for (const name of ["id", "data-folder-id", "aria-current", "data-drop", "aria-label"]) face.removeAttribute(name);
  face.tabIndex = -1;
  face.style.width = `${me.width}px`;
  if (button.closest("li")?.hasAttribute("data-parent")) face.dataset.pile = "";
  ghost.append(face);
  document.body.append(ghost);
  const pointer = { x: first.clientX, y: first.clientY };
  const at = { x: me.left, y: me.top };
  const hang = () => ({ x: pointer.x + 14, y: pointer.y - me.height * 0.45 });
  let tilt = 0;
  let frame = 0;
  let last = performance.now();
  const place = () => {
    ghost.style.transform = `translate(${at.x}px, ${at.y}px) rotate(${tilt}deg)`;
  };
  place();

  const line = document.createElement("div");
  line.className = "folder-drag-line";
  line.setAttribute("aria-hidden", "true");
  line.append(document.createElement("i"));
  const length = Math.max(1, tree.width - 16);
  line.style.width = `${length}px`;
  document.body.append(line);

  document.documentElement.dataset[DRAGGING] = "";
  for (const row of held) row.el.style.opacity = "0";
  const movers = new Set<HTMLElement>();
  // 子文件夹那一块的折痕画在 <ul> 上，不跟着行走：拖着时它的上下沿跟着这一块里第一行与最后一行挪，
  // 整块都在手里时隐去。
  // 先记下直属行的范围，再由内向外合并，不为每条折痕遍历整棵树。
  const ranges = new Map(creases.map((crease) => [crease.ul, crease]));
  const include = (ul: HTMLElement | null, first: number, last: number) => {
    const range = ul && ranges.get(ul);
    if (!range) return;
    range.first = Math.min(range.first, first);
    range.last = Math.max(range.last, last);
  };
  rest.forEach((row, index) => include(row.el.closest(".sidebar-tree"), index, index));
  for (const { ul, first, last } of creases.reverse()) {
    ul.style.setProperty("--crease-ease", `${SETTLE_MS}ms ${SETTLE}`);
    if (last < 0) ul.dataset.creaseHeld = "";
    else include(ul.parentElement!.closest(".sidebar-tree"), first, last);
  }

  let target: DropAim | "top" | null = null;
  let dwell: { row: number; timer: ReturnType<typeof setTimeout> } | null = null;
  let into: number | null = null;

  /** 落点线的位置（按拿起时的坐标），没有线时为 null。 */
  const lineY = () => {
    if (target === null || target === "top" || target.kind !== "gap") return null;
    const next = aimRows[target.gap];
    const before = aimRows[target.gap - 1];
    return next ? next.top : before ? before.top + before.height : tree.top;
  };
  const drawLine = () => {
    const y = lineY();
    const scroll = scrolled();
    const visible = y !== null && y - scroll >= view.top - 1 && y - scroll <= view.bottom + 1;
    if (y === null || !visible || target === null || target === "top" || target.kind !== "gap") {
      line.removeAttribute("data-on");
      return;
    }
    const x = tree.left + 8 + target.depth * INDENT;
    if (!line.hasAttribute("data-on")) line.style.transition = "none";
    const scale = Math.max(0, tree.right - 8 - x) / length;
    line.style.transform = `translate(${x}px, ${y - scroll - 1}px) scaleX(${scale})`;
    line.toggleAttribute("data-on", true);
  };

  // 让开不足 0.1px 的远行只参与原位合拢，不为它们排几秒的延迟。
  const position = (el: HTMLElement, steps: number, shift: number, lean: number) => {
    const near = Math.abs(lean) >= 0.1;
    const offset = shift + (near ? lean : 0);
    const transform = offset ? `translateY(${offset}px)` : "";
    if (el.style.transform !== transform) {
      movers.add(el);
      el.style.transition = `transform ${SETTLE_MS}ms ${SETTLE}`;
      el.style.transitionDelay = `${near ? steps * STAGGER_MS : 0}ms`;
      el.style.transform = transform;
    }
    return offset;
  };
  /** 各行摆到位：原位合上，线两边的让开。 */
  const arrange = () => {
    const gap = target !== null && target !== "top" && target.kind === "gap" ? target.gap : null;
    rest.forEach((row, index) => {
      let lean = 0;
      let steps = 0;
      if (gap !== null && !calm) {
        steps = index < gap ? gap - 1 - index : index - gap;
        lean = (index < gap ? -1 : 1) * LEAN * FALLOFF ** steps;
      }
      offsets[index] = position(row.el, steps, shifts[index], lean);
      row.button.toggleAttribute(
        "data-folder-drop",
        target !== null && target !== "top" && target.kind === "into" && target.row === index,
      );
    });
    lead.forEach((el, index) => {
      const steps = (gap ?? 0) + lead.length - 1 - index;
      position(el, steps, 0, gap !== null && !calm ? -LEAN * FALLOFF ** steps : 0);
    });
    head?.toggleAttribute("data-folder-drop", target === "top");
    for (const { ul, first, last, height } of creases) {
      if (last < 0 || calm) continue;
      const scale = Math.max(0, 1 + (offsets[last] - offsets[first]) / height);
      ul.style.setProperty("--crease-transform", `translateY(${offsets[first]}px) scaleY(${scale})`);
      ul.style.setProperty("--crease-delay", rest[first].el.style.transitionDelay);
    }
    drawLine();
  };

  /** 指针在哪里，落点就在哪里。坐标按“原位已经合上”的排列算，不受让开的那几像素影响。 */
  const aim = (x: number, viewY: number): DropAim | "top" | null => {
    if (x < bounds.left - 48 || x > bounds.right + 48) return null;
    const y = viewY + scrolled();
    // 拖到本库的标题上：移到最外面一层的最后。
    if (
      headRect &&
      me.depth > 0 &&
      y >= headRect.top &&
      y < headRect.bottom &&
      x >= headRect.left &&
      x <= headRect.right
    )
      return "top";
    if (aimRows.length === 0) return { kind: "gap", gap: 0, depth: 0, parent: null, position: 0 };
    const spot = rowAt(aimRows, y);
    if (!spot) return null;
    // 停在一行的中段：放进这个文件夹。普通文件夹不放进智能文件夹。
    if (spot.part > INTO_BAND[0] && spot.part < INTO_BAND[1] && canDropInto(me, aimRows[spot.row])) {
      if (into === spot.row) return { kind: "into", row: spot.row };
      if (dwell?.row !== spot.row) {
        if (dwell) clearTimeout(dwell.timer);
        const row = spot.row;
        dwell = {
          row,
          timer: setTimeout(() => {
            into = row;
            retarget();
          }, INTO_MS),
        };
      }
    } else {
      if (dwell) clearTimeout(dwell.timer);
      dwell = null;
      into = null;
    }
    const gap = spot.part < 0.5 ? spot.row : spot.row + 1;
    return gapAim(aimRows, gap, me.depth, Math.round((x - down.clientX) / INDENT), me.smart);
  };
  const retarget = () => {
    let next = aim(pointer.x, pointer.y);
    // 自己原来的位置上不画线。
    if (
      next !== null &&
      next !== "top" &&
      next.kind === "gap" &&
      next.parent === home.parent &&
      next.position === home.position
    )
      next = null;
    const same = next === "top" || target === "top" ? next === target : sameAim(next, target);
    if (same) return false;
    target = next;
    arrange();
    return true;
  };

  /** 拖到滚动区上下边缘时滚动。 */
  const autoScroll = () => {
    if (!scroller) return;
    const up = view.top + EDGE - pointer.y;
    const down = pointer.y - (view.bottom - EDGE);
    const speed = up > 0 ? -Math.min(1, up / EDGE) : down > 0 ? Math.min(1, down / EDGE) : 0;
    if (speed === 0 || pointer.x < bounds.left - 48 || pointer.x > bounds.right + 48) return;
    const before = scroller.scrollTop;
    scroller.scrollTop += Math.ceil(Math.abs(speed) * SCROLL_MAX) * Math.sign(speed);
    if (scroller.scrollTop !== before) {
      // 各行跟着滚走了，让开的位置与线都按新的滚动重新算。
      if (!retarget()) drawLine();
    }
  };
  const follow = (now: number) => {
    if (line.style.transition) line.style.transition = "";
    const k = calm ? 1 : 1 - Math.exp(-(now - last) / FOLLOW_MS);
    last = now;
    const to = hang();
    const vx = (to.x - at.x) * k;
    at.x += vx;
    at.y += (to.y - at.y) * k;
    tilt += ((calm ? 0 : Math.max(-2.5, Math.min(2.5, vx * 0.35))) - tilt) * 0.2;
    place();
    autoScroll();
    frame = requestAnimationFrame(follow);
  };
  frame = requestAnimationFrame(follow);
  // 拿起来的那一下：缩到 90%，带一个小的“啵”。
  face.style.setProperty("--held-pop", spring(0.6));
  requestAnimationFrame(() => {
    face.dataset.held = "";
  });
  if (!retarget()) arrange();

  const clear = () => {
    for (const { ul } of creases) {
      for (const name of ["--crease-transform", "--crease-delay", "--crease-ease"]) ul.style.removeProperty(name);
      delete ul.dataset.creaseHeld;
    }
    for (const el of movers) {
      el.style.transition = "";
      el.style.transitionDelay = "";
      el.style.transform = "";
    }
    for (const row of all) {
      row.el.style.opacity = "";
      row.button.removeAttribute("data-folder-drop");
    }
    head?.removeAttribute("data-folder-drop");
    ghost.remove();
    line.remove();
    delete document.documentElement.dataset[DRAGGING];
  };
  const stop = (swallowClick = true) => {
    signal.removeEventListener("abort", dispose);
    cancelAnimationFrame(frame);
    if (dwell) clearTimeout(dwell.timer);
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancel, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", cancel);
    // 松手后浏览器还会补一次点击：这一次不算选中。
    if (!swallowClick) return;
    const swallow = (event: Event) => {
      event.stopPropagation();
      event.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, true), 60);
  };
  /** 取消：各行弹回，手里的那张飞回原位。 */
  const cancel = (event?: Event) => {
    if (event instanceof PointerEvent && event.pointerId !== down.pointerId) return;
    stop();
    target = null;
    line.removeAttribute("data-on");
    for (const row of rest) row.button.removeAttribute("data-folder-drop");
    for (const el of movers) {
      el.style.transitionDelay = "0ms";
      el.style.transform = "";
    }
    for (const { ul } of creases) {
      ul.style.removeProperty("--crease-transform");
      ul.style.setProperty("--crease-delay", "0ms");
      delete ul.dataset.creaseHeld;
    }
    head?.removeAttribute("data-folder-drop");
    delete face.dataset.held;
    if (calm) {
      clear();
      return;
    }
    ghost
      .animate(
        [{ transform: ghost.style.transform }, { transform: `translate(${me.left}px, ${me.top - scrolled()}px)` }],
        {
          duration: SETTLE_MS,
          easing: SETTLE,
          fill: "forwards",
        },
      )
      .finished.then(clear, clear);
  };
  const move = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    retarget();
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    const chosen = target;
    if (chosen === null) {
      cancel();
      return;
    }
    stop();
    const from = new Map<string, Place>();
    for (const row of rest) {
      const rect = row.el.getBoundingClientRect();
      from.set(row.id, { top: rect.top, left: rect.left, scale: 1 });
    }
    for (const row of held) from.set(row.id, { top: at.y + (row.top - me.top) * 0.9, left: at.x, scale: 0.9 });
    const to: FolderMove =
      chosen === "top"
        ? { parent: null, position: LAST }
        : chosen.kind === "into"
          ? { parent: rest[chosen.row].id, position: LAST }
          : { parent: chosen.parent, position: chosen.position };
    void moveAndSettle(nav, me.id, () => host.move(me.id, to), from, clear);
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancel, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", cancel);
  function dispose() {
    stop(false);
    clear();
  }
  signal.addEventListener("abort", dispose);
}
