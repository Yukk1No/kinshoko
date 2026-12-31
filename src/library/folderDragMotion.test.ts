// 挪完的落定动画（#636，Item #176 P2-3）：等目录真的换了顺序再量新位置，挪过去的那一行从旧位置滑过来。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { animations, setMedia } from "../test/platform";
import { armFolderDrag } from "./folderDrag";
import { moveAndSettle, placesNow } from "./folderDragMotion";

/** 侧栏的样子：每一行是 `.k-fluid-row > button[data-folder-id]`，第几行就在第几个 30 px；末尾是读屏播报。 */
function sidebar(ids: string[]) {
  const nav = document.createElement("nav");
  const list = document.createElement("ul");
  for (const id of ids) {
    const row = document.createElement("div");
    row.className = "k-fluid-row";
    const button = document.createElement("button");
    button.dataset.folderId = id;
    row.append(button);
    list.append(row);
  }
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  nav.append(list, status);
  document.body.append(nav);
  return { nav, list, status };
}

/** 一行上那段动画的起始位移。 */
const startOf = (el: Element) => (animations(el)[0]?.effect.getKeyframes() as Keyframe[] | undefined)?.[0]?.transform;

const rowOf = (nav: Element, id: string) =>
  nav.querySelector(`button[data-folder-id="${id}"]`)?.closest(".k-fluid-row") as HTMLElement;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const rows = [...(this.parentElement?.children ?? [])];
    const top = this.classList.contains("k-fluid-row") ? rows.indexOf(this) * 30 : 0;
    return { top, left: 0, width: 200, height: 30, right: 200, bottom: top + 30, x: 0, y: top } as DOMRect;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  setMedia("(prefers-reduced-motion: reduce)", false);
});

/** 和真的一样：挪动先答应，读屏的那一句先写上，目录过一会儿才按新顺序重画。 */
function moveLater(nav: HTMLElement, list: HTMLElement, status: HTMLElement) {
  return async () => {
    await Promise.resolve();
    status.textContent = "甲移到了顶层的第 2 个";
    setTimeout(() => list.append(rowOf(nav, "a")), 20);
  };
}

it("500 行换落点不再逐行反查下标，位移没变的行不重写 transform", async () => {
  const { nav, list } = sidebar(Array.from({ length: 500 }, (_, i) => String(i)));
  nav.className = "sidebar";
  nav.getBoundingClientRect = () => new DOMRect(0, 0, 200, 600);
  // 大目录的测量也按下标直接读，不让测试替身本身反复遍历 500 个兄弟节点。
  [...list.children].forEach((row, index) => {
    row.getBoundingClientRect = () => new DOMRect(0, index * 30, 200, 30);
  });
  const button = list.querySelector("button")!;
  const last = list.lastElementChild as HTMLElement;
  const pointer = (clientY: number) => new PointerEvent("pointermove", { clientX: 10, clientY });
  armFolderDrag(button, new PointerEvent("pointerdown", { clientX: 10, clientY: 10 }), { move: vi.fn() });
  window.dispatchEvent(pointer(61));
  const transform = vi.spyOn(last.style, "transform", "set");
  const lookup = vi.spyOn(Array.prototype, "indexOf");
  try {
    window.dispatchEvent(pointer(91));
    const scans = lookup.mock.calls.filter(([item]) => item?.button instanceof HTMLButtonElement).length;
    expect(last.style.transform).toBe("translateY(-30px)");
    expect.soft(scans).toBe(0);
    const line = document.querySelector<HTMLElement>(".folder-drag-line")!;
    expect(line.style.transform).toContain("scaleX(");
    expect(parseFloat(last.style.transitionDelay)).toBeLessThanOrEqual(280);
    expect(transform).not.toHaveBeenCalled();
  } finally {
    lookup.mockRestore();
    window.dispatchEvent(new PointerEvent("pointercancel"));
    animations(document.querySelector(".folder-drag-ghost")!)[0].finish();
    await Promise.resolve();
  }
});

it("拖起整支后隐藏该支折痕，剩下的嵌套折痕跟随首尾两行", async () => {
  const ids = ["a", "a1", "b", "b1", "b11", "c"];
  const { nav, list } = sidebar(ids);
  nav.className = "sidebar";
  list.className = "sidebar-tree";
  const rows = ids.map((id, index) => {
    const row = rowOf(nav, id);
    row.getBoundingClientRect = () => new DOMRect(0, index * 30, 200, 30);
    row.querySelector("button")!.dataset.depth = String(id.length - 1);
    return row;
  });
  const nest = (parent: HTMLElement, child: HTMLElement) => {
    const ul = document.createElement("ul");
    ul.className = "sidebar-tree";
    parent.after(ul);
    ul.append(child);
    return ul;
  };
  const held = nest(rows[0], rows[1]);
  const outer = nest(rows[2], rows[3]);
  const inner = nest(rows[3], rows[4]);
  Object.defineProperty(outer, "offsetHeight", { value: 60 });
  Object.defineProperty(inner, "offsetHeight", { value: 30 });
  armFolderDrag(rows[0].querySelector("button")!, new PointerEvent("pointerdown", { clientY: 10 }), { move: vi.fn() });
  window.dispatchEvent(new PointerEvent("pointermove", { clientY: 91 }));
  try {
    expect(held.hasAttribute("data-crease-held")).toBe(true);
    expect(outer.style.getPropertyValue("--crease-transform")).toBe(
      `translateY(-64.2px) scaleY(${1 + (-66 + 64.2) / 56})`,
    );
    expect(inner.style.getPropertyValue("--crease-transform")).toBe("translateY(-66px) scaleY(1)");
  } finally {
    window.dispatchEvent(new PointerEvent("pointercancel"));
    animations(document.querySelector(".folder-drag-ghost")!)[0].finish();
    await Promise.resolve();
  }
  expect(held.hasAttribute("data-crease-held")).toBe(false);
});

it("Alt + 方向键挪完：读屏的那一句先到也不算重画，等行换了位置再从旧位置滑过去", async () => {
  const { nav, list, status } = sidebar(["a", "b", "c"]);
  await moveAndSettle(nav, "a", moveLater(nav, list, status), placesNow(nav));
  const moved = animations(rowOf(nav, "a"));
  expect(moved).toHaveLength(1);
  expect(startOf(rowOf(nav, "a"))).toBe("translate(0px, -60px) scale(1)");
  expect(startOf(rowOf(nav, "b"))).toBe("translate(0px, 30px) scale(1)");
});

it("放进折起的文件夹时它先展开、多出几行：那不算挪好，等挪的那一行自己换了位置", async () => {
  const { nav, list, status } = sidebar(["a", "b", "c"]);
  const run = async () => {
    await Promise.resolve();
    status.textContent = "甲移到了乙里的第 1 个";
    setTimeout(() => {
      const unfolded = sidebar(["x"]).list.firstElementChild as HTMLElement;
      list.append(unfolded);
    }, 5);
    setTimeout(() => list.append(rowOf(nav, "a")), 120);
  };
  await moveAndSettle(nav, "a", run, placesNow(nav));
  expect(startOf(rowOf(nav, "a"))).toBe("translate(0px, -90px) scale(1)");
});

it("减弱动效时直接到新位置，焦点照样落在挪过去的那一行", async () => {
  setMedia("(prefers-reduced-motion: reduce)", true);
  const { nav, list, status } = sidebar(["a", "b", "c"]);
  const row = rowOf(nav, "b");
  const read = vi.mocked(row.getBoundingClientRect);
  await moveAndSettle(nav, "a", moveLater(nav, list, status), placesNow(nav));
  expect(read.mock.instances).not.toContain(row);
  expect(animations(rowOf(nav, "a"))).toEqual([]);
  await waitFor(() => expect(document.activeElement).toBe(nav.querySelector('[data-folder-id="a"]')));
});

it("drag lifetime follows the initiating pointer and ends on unmount", () => {
  setMedia("(prefers-reduced-motion: reduce)", true);
  const { nav } = sidebar(["a", "b"]);
  nav.className = "sidebar";
  const dispose = armFolderDrag(nav.querySelector("button")!, new PointerEvent("pointerdown", { pointerId: 1 }), {
    move: vi.fn(),
  });
  const dragging = () => document.documentElement.hasAttribute("data-folder-dragging");
  try {
    window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientY: 31 }));
    expect(dragging()).toBe(true);
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 2 }));
    expect(dragging()).toBe(true);
    dispose();
    expect(dragging()).toBe(false);
  } finally {
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 }));
  }
});
