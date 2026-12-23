import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { useState } from "react";
import { fakeBackend } from "../test/backend";
import { Viewer } from "./Viewer";
import type { ImageDetail } from "../bindings/ImageDetail";

const testImageDetail = (id = "img"): ImageDetail => ({
  id,
  originalName: `${id}.png`,
  width: 10,
  height: 10,
  folders: [],
  note: { manual: null, sources: [] },
  collectedAt: 0,
  sourceLinks: [],
  deletedAt: null,
  rating: { imageId: id, suggested: null, manual: null, effective: null },
  versions: { previous: null, newer: [] },
  taggingFailure: null,
});

describe("Viewer Dock overflow", () => {
  const card = { id: "a", width: 800, height: 600, thumbnail: "", adult: false };
  let backend: ReturnType<typeof fakeBackend.typed>;
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    mockConvertFileSrc("windows");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 800));
    backend = fakeBackend.typed({ image: (args) => testImageDetail(args.imageId), pin_reference: null });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const pins = () => backend.calls("pin_reference").map((c) => c.args);

  const narrowStage = (width = 198) =>
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("viewer-stage") ? width : 1000;
    });

  it("opens the overflow from the keyboard, runs an action, and returns focus on Escape", async () => {
    narrowStage();
    const close = vi.fn();
    render(<Viewer libraryId="L1" card={card} onClose={close} />);
    const trigger = screen.getByRole("button", { name: "更多操作" });
    screen.getByRole("button", { name: /^适应窗口/ }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(trigger);
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu", { name: "更多操作" });
    const crop = within(menu).getByRole("menuitemcheckbox", { name: /^框选局部/ });
    const pin = within(menu).getByRole("menuitem", { name: /^钉住整图/ });
    await waitFor(() => expect(document.activeElement).toBe(crop));
    fireEvent.keyDown(crop, { key: "ArrowDown" });
    await waitFor(() => expect(document.activeElement).toBe(pin));
    fireEvent.keyDown(pin, { key: "Enter" });
    await waitFor(() => expect(pins()).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const reopened = await screen.findByRole("menuitemcheckbox", { name: /^框选局部/ });
    await waitFor(() => expect(document.activeElement).toBe(reopened));
    fireEvent.keyDown(reopened, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(close).not.toHaveBeenCalled();
  });

  it("画面低到工具条会挡住中心时，只留更多入口，钉图仍可用", async () => {
    narrowStage(256);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(76);
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: /^适应窗口/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^钉住整图/ }));
    await waitFor(() => expect(pins()).toHaveLength(1));
  });

  it("announces the active view mode and checked tools in the overflow", async () => {
    narrowStage(92);
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const trigger = screen.getByRole("button", { name: "更多操作" });
    const open = async () => {
      fireEvent.click(trigger);
      return within(await screen.findByRole("menu", { name: "更多操作" }));
    };
    let menu = await open();
    const fit = menu.getByRole("menuitemradio", { name: /^适应窗口/, checked: true });
    // 图标都在左槽，名称里只有字，勾在名称后面，快捷键在行尾。
    for (const row of [
      fit,
      menu.getByRole("menuitemradio", { name: /^原始像素/ }),
      menu.getByRole("menuitemcheckbox", { name: /^水平翻转/ }),
    ]) {
      expect(row.querySelector(".k-item-ind > svg")).not.toBeNull();
      expect(row.querySelector(".k-item-label")?.children).toHaveLength(0);
      expect(row.querySelector(".k-item-meta")).toBeNull();
    }
    // 水平翻转是左右对调：中线是竖的，三角在两边。
    expect(
      menu
        .getByRole("menuitemcheckbox", { name: /^水平翻转/ })
        .querySelector(".lucide-triangles-centerline-dashed-vertical"),
    ).not.toBeNull();
    expect(fit.querySelector(".k-item-label ~ .k-item-check")).not.toBeNull();
    expect(fit.querySelector(":scope > .k-kbd")?.textContent).toBe("0");
    fireEvent.click(menu.getByRole("menuitemradio", { name: /^原始像素/, checked: false }));

    menu = await open();
    expect(menu.getByRole("menuitemradio", { name: /^原始像素/, checked: true })).toBeTruthy();
    expect(menu.getByRole("menuitemradio", { name: /^适应窗口/, checked: false })).toBeTruthy();
    fireEvent.click(menu.getByRole("menuitemcheckbox", { name: /^水平翻转/, checked: false }));

    menu = await open();
    expect(menu.getByRole("menuitemcheckbox", { name: /^水平翻转/, checked: true })).toBeTruthy();
    fireEvent.click(menu.getByRole("menuitemcheckbox", { name: /^框选局部/, checked: false }));

    menu = await open();
    expect(menu.getByRole("menuitemcheckbox", { name: /^框选局部/, checked: true })).toBeTruthy();
  });

  it("keeps Escape working when hiding Details replaces the overflow trigger", async () => {
    let width = 92;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    const close = vi.fn();
    function Fixture() {
      const [inspectorOpen, setInspectorOpen] = useState(true);
      return (
        <Viewer
          libraryId="L1"
          card={card}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => {
            width = 372;
            setInspectorOpen(false);
            fireEvent.resize(window);
          }}
          onClose={close}
        />
      );
    }
    render(<Fixture />);
    const trigger = screen.getByRole("button", { name: "更多操作" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const hide = await screen.findByRole("menuitem", { name: /^隐藏详情/ });
    hide.focus();
    fireEvent.keyDown(hide, { key: "Enter" });
    const details = await screen.findByRole("button", { name: /^显示详情/ });
    expect(trigger.isConnected).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(details));
    fireEvent.keyDown(details, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([92, 372])("preserves focus when the Details shortcut widens the detached Dock to %i px", async (wide) => {
    let width = 8;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    const close = vi.fn();
    function Fixture() {
      const [inspectorOpen, setInspectorOpen] = useState(true);
      return (
        <Viewer
          libraryId="L1"
          card={card}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => {
            width = wide;
            setInspectorOpen(false);
            fireEvent.resize(window);
          }}
          onClose={close}
        />
      );
    }
    render(<Fixture />);
    const trigger = screen.getByRole("button", { name: "更多操作" });
    expect(trigger.closest("[data-detached]")).not.toBeNull();
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "i", code: "KeyI" });
    const replacement = await screen.findByRole("button", { name: wide === 92 ? "更多操作" : /^显示详情/ });
    expect(trigger.isConnected).toBe(false);
    expect(document.activeElement).toBe(replacement);
    fireEvent.keyDown(replacement, { key: "Escape", code: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps Escape working after hiding and reopening Details with I", async () => {
    let width = 92;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    const close = vi.fn();
    function Fixture() {
      const [inspectorOpen, setInspectorOpen] = useState(true);
      return (
        <Viewer
          libraryId="L1"
          card={card}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => {
            width = inspectorOpen ? 372 : 92;
            setInspectorOpen(!inspectorOpen);
            fireEvent.resize(window);
          }}
          onClose={close}
        />
      );
    }
    render(<Fixture />);
    screen.getByRole("button", { name: "更多操作" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "i", code: "KeyI" });
    const details = await screen.findByRole("button", { name: /^显示详情/ });
    expect(document.activeElement).toBe(details);
    fireEvent.keyDown(document.activeElement!, { key: "i", code: "KeyI" });
    const overflow = await screen.findByRole("button", { name: "更多操作" });
    expect(details.isConnected).toBe(false);
    expect(document.activeElement).toBe(overflow);
    fireEvent.keyDown(document.activeElement!, { key: "Escape", code: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("removes the detached Dock when the workspace is hidden and restores it when shown", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.closest("[hidden]") ? 0 : 8;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.closest("[hidden]") ? 0 : 800;
    });
    const fixture = (hidden: boolean) => (
      <div className="app-workspace" hidden={hidden}>
        <Viewer libraryId="L1" card={card} onClose={() => {}} />
      </div>
    );
    const { rerender } = render(fixture(false));
    expect(screen.getByRole("button", { name: "更多操作" }).closest("[data-detached]")).not.toBeNull();
    rerender(fixture(true));
    fireEvent.resize(window);
    expect(screen.queryByRole("button", { name: "更多操作" })).toBeNull();
    expect(document.querySelector(".viewer-dock[data-detached]")).toBeNull();
    rerender(fixture(false));
    fireEvent.resize(window);
    expect(screen.getByRole("button", { name: "更多操作" }).closest("[data-detached]")).not.toBeNull();
  });

  it("offers all four Background swatches in the narrow Dock's overflow", async () => {
    narrowStage();
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
    const menu = await screen.findByRole("menu", { name: "更多操作" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "背景" }));
    const checker = await screen.findByRole("menuitemradio", { name: "棋盘格" });
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(4);
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    const capture = vi.spyOn(stage, "setPointerCapture");
    fireEvent.pointerDown(checker, { pointerId: 1, button: 0 });
    expect(capture).not.toHaveBeenCalled();
    fireEvent.pointerUp(checker, { pointerId: 1 });
    fireEvent.click(checker);
    await waitFor(() => expect(stage.dataset.background).toBe("checker"));
  });
});
