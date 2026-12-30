import { act, fireEvent, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  changed,
  group,
  hair,
  ipc,
  lists,
  openSwitcher,
  pane,
  press,
  settle,
  setupPanel,
  show,
} from "./DeskGroupsPanel.fixtures";

vi.mock("../ipc", async () => (await import("./DeskGroupsPanel.fixtures")).ipcModule);
setupPanel();
afterEach(() => {
  vi.restoreAllMocks();
});

it.each([
  [640, 480],
  [1280, 800],
])("%i × %i 展开“更早”后名单留在标题下方，Esc 回到标题", async (width, height) => {
  const recent = ["光影", "衣褶", "山林", "水面"].map((name) => group(name, name));
  const older = ["雾港", "衣纹", "旧街", "留白"].map((name) => group(name, name));
  await show(lists({ favorites: [hair], recent, older }));

  // jsdom 不排版。只给出窗口、标题和浮层的尺寸，交给真实浮层决定朝向。
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(width);
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(height);
  const title = within(pane()).getByRole("button", { name: hair.name });
  vi.spyOn(title, "getBoundingClientRect").mockReturnValue(new DOMRect(64, 20, 188, 32));
  const popup = await openSwitcher();
  const positioner = popup.closest<HTMLElement>(".k-positioner")!;
  vi.spyOn(positioner, "offsetWidth", "get").mockReturnValue(264);
  const measure = async (px: number) => {
    vi.spyOn(positioner, "offsetHeight", "get").mockReturnValue(px);
    await act(async () => {
      fireEvent.resize(window);
    });
  };

  // 折叠时能放下。展开后在 480 高的窗口中，标题下只剩 410 px，右侧却能放下 455 px。
  await measure(367);
  expect(popup.dataset.side).toBe("bottom");
  const toggle = within(popup).getByRole("button", { name: /^更早/ });
  await press(toggle);
  expect(within(popup).getByRole("list", { name: "更早" })).toBeTruthy();
  await measure(455);
  expect(popup.dataset.side).toBe("bottom");

  fireEvent.keyDown(toggle, { key: "Escape" });
  await settle();
  expect(document.activeElement).toBe(title);
});

const coat = group("o1", "衣纹");
const at = { clientX: 160, clientY: 316 };

async function pickCoat(pointerType = "mouse") {
  await show(lists({ older: [coat] }));
  const popup = await openSwitcher();
  await press(within(popup).getByRole("button", { name: /^更早/ }));
  const row = within(popup).getByRole("button", { name: coat.name });
  fireEvent(row, new PointerEvent("click", { ...at, pointerType, detail: 1, bubbles: true }));
  await settle();
  expect(ipc.switchTo).toHaveBeenCalledExactlyOnceWith(coat.id);
}

it.each([false, true])("名单收起后的第二击不能移出底下的图（切组已回执 %s）", async (switched) => {
  await pickCoat();
  if (switched) await changed(lists({ onDesk: coat.id, recent: [coat] }));
  const remove = pane().querySelector<HTMLButtonElement>(".desk-plate .is-remove")!;
  const second = { ...at, detail: 2 };
  fireEvent.mouseDown(remove, second);
  fireEvent.click(remove, second);
  expect(ipc.removeMember).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(pane().querySelector(".desk-title"));

  fireEvent.mouseDown(remove, { ...at, detail: 1 });
  fireEvent.click(remove, { ...at, detail: 1 });
  await settle();
  expect(ipc.removeMember).toHaveBeenCalledExactlyOnceWith(switched ? coat.id : hair.id, "m1");
});

it("同处续击即使重新计数也不移出，拖走未点成后允许下一次单击", async () => {
  await pickCoat();
  const remove = pane().querySelector<HTMLButtonElement>(".is-remove")!;
  const press = { ...at, detail: 1 };
  expect(fireEvent.mouseDown(remove, press)).toBe(false);
  fireEvent.mouseUp(pane(), press);
  fireEvent.mouseDown(remove, press);
  fireEvent.click(remove, press);
  await settle();
  expect(ipc.removeMember).toHaveBeenCalledExactlyOnceWith(hair.id, "m1");
});

it("触摸选组后，第二次轻触即使合成鼠标坐标偏移且重新计数也不移出", async () => {
  await pickCoat("touch");
  const remove = pane().querySelector<HTMLButtonElement>(".is-remove")!;
  const touch = { clientX: 161, clientY: 309, pointerType: "touch", pointerId: 3 };
  fireEvent.pointerDown(remove, touch);
  fireEvent.pointerUp(remove, touch);
  fireEvent.mouseDown(remove, { ...touch, detail: 1 });
  fireEvent(remove, new PointerEvent("click", { ...touch, detail: 1, bubbles: true }));
  expect(ipc.removeMember).not.toHaveBeenCalled();

  fireEvent.pointerDown(remove, touch);
  fireEvent.pointerUp(remove, touch);
  fireEvent.click(remove, { ...touch, detail: 1 });
  await settle();
  expect(ipc.removeMember).toHaveBeenCalledExactlyOnceWith(hair.id, "m1");
});

it("触摸选组后允许同处鼠标单击", async () => {
  await pickCoat("touch");
  const remove = pane().querySelector<HTMLButtonElement>(".is-remove")!;
  fireEvent.pointerDown(remove, { ...at, pointerType: "mouse" });
  fireEvent.mouseDown(remove, { ...at, detail: 1 });
  fireEvent.click(remove, { ...at, detail: 1 });
  await settle();
  expect(ipc.removeMember).toHaveBeenCalledExactlyOnceWith(hair.id, "m1");
});

it("换组后在别处主动单击仍可移出", async () => {
  await pickCoat();
  const remove = pane().querySelector<HTMLButtonElement>(".is-remove")!;
  const elsewhere = { clientX: 270, clientY: 150, detail: 1 };
  fireEvent.mouseDown(remove, elsewhere);
  fireEvent.click(remove, elsewhere);
  await settle();
  expect(ipc.removeMember).toHaveBeenCalledExactlyOnceWith(hair.id, "m1");
});

it.each([1, 0.75])("缩矮名单时让键盘所在的末行完整可见，不改焦点（缩放 %s）", async (scale) => {
  const resize = new Map<Element, () => void>();
  vi.spyOn(globalThis, "ResizeObserver").mockImplementation(
    class {
      callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        resize.set(target, () => this.callback([{ target } as ResizeObserverEntry], this));
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const last = group("empty", "留白");
  await show(lists({ older: [coat, last] }));
  const popup = await openSwitcher();
  await press(within(popup).getByRole("button", { name: /^更早/ }));
  const lane = popup.querySelector<HTMLElement>(".desk-switcher-list")!;
  const row = within(popup).getByRole("button", { name: last.name });
  fireEvent.keyDown(document.activeElement!, { key: "Tab" });
  row.focus();
  fireEvent.keyUp(row, { key: "Tab" });
  expect(document.activeElement).toBe(row);
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(71, 65 + 377 * scale, 240, 44 * scale));
  const bounds = vi.spyOn(lane, "getBoundingClientRect");
  bounds.mockReturnValue(new DOMRect(71, 65, 240, 421 * scale));
  const height = vi.spyOn(lane, "clientHeight", "get").mockReturnValue(421);
  lane.scrollTop = 63;
  resize.get(lane)?.();
  expect(lane.scrollTop).toBe(63);
  bounds.mockReturnValue(new DOMRect(71, 65, 240, 221 * scale));
  height.mockReturnValue(221);
  resize.get(lane)?.();
  expect(lane.scrollTop).toBe(263);

  // 内容变高、名单视口不变时，焦点行又向下移动一行。
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(71, 65 + 221 * scale, 240, 44 * scale));
  resize.get(lane.firstElementChild!)?.();
  expect(lane.scrollTop).toBe(307);
  expect(document.activeElement).toBe(row);
});
