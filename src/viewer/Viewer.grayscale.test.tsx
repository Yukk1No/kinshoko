import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { fakeBackend } from "../test/backend";
import { keymapRegistry } from "../keymap/registry";
import { Viewer } from "./Viewer";
import { ViewerViewMenuItems } from "./ViewerParts";
import { Menu, MenuPopup } from "../ui/Menu";
import type { ImageDetail } from "../bindings/ImageDetail";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const detail = (id: string): ImageDetail => ({
  id,
  originalName: `${id}.png`,
  width: 800,
  height: 600,
  folders: [],
  note: { manual: null, sources: [] },
  collectedAt: 0,
  sourceLinks: [],
  deletedAt: null,
  rating: { imageId: id, suggested: null, manual: null, effective: null },
  versions: { previous: null, newer: [] },
  taggingFailure: null,
});

const card = { id: "a", width: 800, height: 600, thumbnail: "", adult: false };
let backend: ReturnType<typeof fakeBackend.typed>;

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 800));
  mockConvertFileSrc("windows");
  backend = fakeBackend.typed({
    image: (args) => detail(args.imageId),
    copy_reference_image: null,
    pin_reference: null,
  });
});
afterEach(() => vi.restoreAllMocks());

const view = () => screen.getByRole("region", { name: "原图查看器" });
const picture = () => screen.getByAltText("正在查看的参考图");
/** 舞台上的三层位图：精确来源、缩小派生图替身、缓存档替身。 */
const layers = () => [...view().querySelectorAll<HTMLImageElement>(".viewer-image, .viewer-stand-in")];
const gray = () => layers().map((img) => img.hasAttribute("data-grayscale"));
const press = (init: KeyboardEventInit = {}) => fireEvent.keyDown(view(), { key: "g", ...init });
const openMenu = async () => {
  fireEvent.contextMenu(picture().parentElement!, { clientX: 200, clientY: 200 });
  return screen.findByRole("menu", { name: "查看器菜单" });
};

describe("查看器黑白预览", () => {
  it("G 单击切换，按住连发、输入法组合中与带 Ctrl / Alt 时不切换", () => {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    expect(picture().getAttribute("data-grayscale")).toBeNull();
    press();
    expect(picture().getAttribute("data-grayscale")).toBe("true");
    press({ repeat: true });
    press({ isComposing: true });
    press({ keyCode: 229 });
    press({ ctrlKey: true });
    press({ altKey: true });
    expect(picture().getAttribute("data-grayscale")).toBe("true");
    press();
    expect(picture().getAttribute("data-grayscale")).toBeNull();
  });

  it("焦点在输入控件或菜单里时 G 不切换", async () => {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const input = document.createElement("input");
    view().appendChild(input);
    fireEvent.keyDown(input, { key: "g" });
    expect(picture().getAttribute("data-grayscale")).toBeNull();
    const menu = await openMenu();
    fireEvent.keyDown(within(menu).getByRole("menuitemcheckbox", { name: /^黑白预览/ }), { key: "g" });
    expect(picture().getAttribute("data-grayscale")).toBeNull();
  });

  it("右键菜单紧跟水平翻转，勾选态与 G 一致", async () => {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const menu = await openMenu();
    const rows = [...menu.querySelectorAll("[role^='menuitem']")].map((row) => row.textContent);
    expect(rows[rows.findIndex((row) => row?.startsWith("水平翻转")) + 1]).toBe("黑白预览G");
    const item = within(menu).getByRole("menuitemcheckbox", { name: /^黑白预览/ });
    expect(item.getAttribute("aria-checked")).toBe("false");
    await act(async () => {
      fireEvent.click(item);
    });
    expect(picture().getAttribute("data-grayscale")).toBe("true");
    const again = within(await openMenu()).getByRole("menuitemcheckbox", { name: /^黑白预览/ });
    expect(again.getAttribute("aria-checked")).toBe("true");
  });

  it("换图、换到另一图库的同一 ID、关掉重开都回到彩色", () => {
    const { rerender, unmount } = render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    press();
    rerender(<Viewer libraryId="L1" card={{ ...card, id: "b" }} onClose={() => {}} />);
    expect(picture().getAttribute("data-grayscale")).toBeNull();
    press();
    rerender(<Viewer libraryId="L2" card={{ ...card, id: "b" }} onClose={() => {}} />);
    expect(picture().getAttribute("data-grayscale")).toBeNull();
    press();
    unmount();
    render(<Viewer libraryId="L2" card={{ ...card, id: "b" }} onClose={() => {}} />);
    expect(picture().getAttribute("data-grayscale")).toBeNull();
  });

  it("每一层位图都跟着黑白，新换上的层出现时已经是黑白", () => {
    const large = { ...card, width: 2000, height: 1600 };
    render(<Viewer libraryId="L1" card={large} onClose={() => {}} />);
    press();
    expect(gray()).not.toContain(false);
    const before = layers().length;
    // 适应窗口读缩小派生图；换到原始像素后精确来源换地址，旧图留下当替身。
    act(() => {
      for (const img of layers()) fireEvent.load(img);
    });
    fireEvent.keyDown(view(), { key: "1" });
    expect(layers().length).toBeGreaterThanOrEqual(before);
    expect(gray()).not.toContain(false);
    press();
    expect(gray()).not.toContain(true);
  });

  it("与翻转并存时框选换算和复制目标不变，选框与舞台不加黑白", async () => {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    fireEvent.keyDown(view(), { key: "h" });
    press();
    expect(picture().getAttribute("data-flipped")).toBe("true");
    const stage = picture().parentElement!;
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 800, clientY: 110, button: 0, shiftKey: true });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 890, clientY: 210 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    expect(view().querySelectorAll("[data-grayscale]")).toHaveLength(layers().length);
    await act(async () => {
      fireEvent.keyDown(stage, { key: "Enter" });
    });
    expect(backend.calls("pin_reference").at(-1)?.args).toMatchObject({
      crop: { x: 10, y: 10, width: 90, height: 100 },
    });
    await act(async () => {
      fireEvent.keyDown(view(), { key: "c", ctrlKey: true });
    });
    expect(backend.calls("copy_reference_image").at(-1)?.args).toEqual({ libraryId: "L1", imageId: "a" });
  });

  it("不给开关时菜单没有这一项，G 归查看器作用域", () => {
    render(
      <Menu.Root open>
        <MenuPopup label="订阅页菜单">
          <ViewerViewMenuItems reset={() => {}} background="mid" setBackground={() => {}} inspectorOpen={false} />
        </MenuPopup>
      </Menu.Root>,
    );
    expect(screen.queryByRole("menuitemcheckbox", { name: /^黑白预览/ })).toBeNull();
    expect(keymapRegistry.match(new KeyboardEvent("keydown", { key: "g" }), "viewer")?.action).toBe("viewer.grayscale");
  });
});

it("顶行与舞台分开，观察按钮、停手和只看画共用状态", () => {
  vi.useFakeTimers();
  try {
    const close = vi.fn();
    render(<Viewer libraryId="L1" card={card} onClose={close} />);
    const bar = view().querySelector("header")!;
    const stage = picture().parentElement!;
    const toggle = within(bar).getByRole("button", { name: /^黑白预览/ });
    fireEvent.click(toggle);
    expect(gray()).toContain(true);
    fireEvent.pointerMove(stage, { clientY: 250 });
    act(() => vi.advanceTimersByTime(2000));
    expect(view().hasAttribute("data-idle")).toBe(true);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(view(), { key: "f" });
    expect(view().hasAttribute("data-focus")).toBe(true);
    expect(bar.hasAttribute("inert")).toBe(true);
    fireEvent.pointerMove(stage, { clientY: 3 });
    expect(bar.hasAttribute("inert")).toBe(false);
    fireEvent.keyDown(view(), { key: "F1" });
    expect(bar.hasAttribute("inert")).toBe(true);
    for (const focus of [true, false]) {
      fireEvent.keyDown(view(), { key: "Escape" });
      fireEvent.keyDown(view(), { key: "Escape", repeat: true });
      expect(view().hasAttribute("data-focus")).toBe(focus);
      expect(close).not.toHaveBeenCalled();
    }
    fireEvent.keyDown(view(), { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("焦点在顶行时不淡出，按钮进出只看画不改变当前观察状态", () => {
  vi.useFakeTimers();
  try {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const stage = picture().parentElement!;
    const button = screen.getByRole("button", { name: "只看画" });
    press();
    act(() => button.focus());
    fireEvent.pointerMove(stage, { clientY: 220 });
    act(() => vi.advanceTimersByTime(2500));
    expect(view().hasAttribute("data-idle")).toBe(false);
    fireEvent.pointerDown(stage, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    expect(document.activeElement).toBe(view());
    fireEvent.click(button);
    expect(view().hasAttribute("data-focus")).toBe(true);
    fireEvent.pointerMove(stage, { clientY: 2 });
    fireEvent.click(screen.getByRole("button", { name: "退出只看画" }));
    expect(view().hasAttribute("data-focus")).toBe(false);
    expect(gray()).toContain(true);
  } finally {
    vi.useRealTimers();
  }
});
