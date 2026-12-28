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

  it("顶行没有加减号时仍显示倍率，大图不足百分之一时不舍入到零", () => {
    narrowStage(520);
    render(<Viewer libraryId="L1" card={{ ...card, width: 200000 }} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: "放大" })).toBeNull();
    expect(screen.getByLabelText("缩放比例").textContent).toBe("<1%");
    fireEvent.keyDown(screen.getByRole("region", { name: "原图查看器" }), { key: "1" });
    expect(screen.getByLabelText("缩放比例").textContent).toBe("100%");
  });

  it("缩窄时加减按钮先让位，仍能读倍率并继续按键", () => {
    let width = 1200;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    screen.getByLabelText("放大").focus();
    width = 520;
    fireEvent.resize(window);
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "原图查看器" }));
    fireEvent.keyDown(document.activeElement!, { key: "=" });
    expect(screen.getByLabelText("缩放比例").textContent).toBe("81%");
  });

  it("最窄时从更多工具读取当前缩放比例", async () => {
    narrowStage(96);
    render(<Viewer libraryId="L1" inspectorOpen card={card} position={{ index: 1, total: 3 }} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "更多工具" }));
    const menu = await screen.findByRole("menu", { name: "更多工具" });
    expect(within(menu).getByRole("menuitem", { name: /^缩放比例/ }).textContent).toBe("缩放比例12%");
  });

  it("opens the overflow from the keyboard, runs an action, and returns focus on Escape", async () => {
    narrowStage(480);
    const close = vi.fn();
    render(<Viewer libraryId="L1" card={card} onClose={close} />);
    const trigger = screen.getByRole("button", { name: "更多工具" });
    screen.getByRole("button", { name: /^水平翻转/ }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(trigger);
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu", { name: "更多工具" });
    const crop = within(menu).getByRole("menuitemcheckbox", { name: /^框选局部/ });
    const pin = within(menu).getByRole("menuitem", { name: /^钉住整图/ });
    await waitFor(() => expect(document.activeElement).toBe(pin));
    fireEvent.keyDown(pin, { key: "ArrowDown" });
    await waitFor(() => expect(document.activeElement).toBe(crop));
    fireEvent.keyDown(crop, { key: "ArrowUp" });
    await waitFor(() => expect(document.activeElement).toBe(pin));
    fireEvent.keyDown(pin, { key: "Enter" });
    await waitFor(() => expect(pins()).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const reopened = await screen.findByRole("menuitem", { name: /^钉住整图/ });
    await waitFor(() => expect(document.activeElement).toBe(reopened));
    fireEvent.keyDown(reopened, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(close).not.toHaveBeenCalled();
  });

  it("窄窗工具收到顶行更多里，钉图仍可用", async () => {
    narrowStage(196);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(76);
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: /^适应窗口/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "更多工具" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^钉住整图/ }));
    await waitFor(() => expect(pins()).toHaveLength(1));
  });

  it("announces the active view mode and checked tools in the overflow", async () => {
    narrowStage(92);
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const trigger = screen.getByRole("button", { name: "更多工具" });
    const open = async () => {
      await waitFor(() => expect(screen.queryByRole("menu", { name: "更多工具" })).toBeNull());
      fireEvent.click(trigger);
      return within(await screen.findByRole("menu", { name: "更多工具" }));
    };
    let menu = await open();
    fireEvent.click(menu.getByRole("menuitem", { name: /^缩放比例/ }));
    let zoom = within(await screen.findByRole("menu", { name: /^缩放比例/ }));
    const fit = zoom.getByRole("menuitemradio", { name: /^适应窗口/, checked: true });
    // 图标都在左槽，名称里只有字，勾在名称后面，快捷键在行尾。
    for (const row of [
      fit,
      zoom.getByRole("menuitemradio", { name: /^原始像素/ }),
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
    fireEvent.click(zoom.getByRole("menuitemradio", { name: /^原始像素/, checked: false }));

    menu = await open();
    fireEvent.click(menu.getByRole("menuitem", { name: /^缩放比例/ }));
    zoom = within(await screen.findByRole("menu", { name: /^缩放比例/ }));
    expect(zoom.getByRole("menuitemradio", { name: /^原始像素/, checked: true })).toBeTruthy();
    expect(zoom.getByRole("menuitemradio", { name: /^适应窗口/, checked: false })).toBeTruthy();
    fireEvent.click(menu.getByRole("menuitemcheckbox", { name: /^水平翻转/, checked: false }));

    menu = await open();
    expect(screen.getByRole("button", { name: /^水平翻转/, pressed: true })).toBeTruthy();
    fireEvent.click(menu.getByRole("menuitemcheckbox", { name: /^框选局部/, checked: false }));

    await waitFor(() => expect(trigger.closest("header")?.hasAttribute("inert")).toBe(true));
  });

  it("keeps focus on the overflow trigger when hiding Details widens the toolbar", async () => {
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
            width = 1000;
            setInspectorOpen(false);
            fireEvent.resize(window);
          }}
          onClose={close}
        />
      );
    }
    render(<Fixture />);
    const trigger = screen.getByRole("button", { name: "更多工具" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const hide = await screen.findByRole("menuitem", { name: /^隐藏详情/ });
    hide.focus();
    fireEvent.keyDown(hide, { key: "Enter" });
    expect(await screen.findByRole("button", { name: /^显示详情/ })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([92, 1000])("preserves focus when the Details shortcut widens the toolbar to %i px", async (wide) => {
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
    const trigger = screen.getByRole("button", { name: "更多工具" });
    expect(trigger.closest(".viewer-bar")).not.toBeNull();
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "i", code: "KeyI" });
    if (wide === 1000) expect(await screen.findByRole("button", { name: /^显示详情/ })).toBeTruthy();
    expect(document.activeElement).toBe(trigger);
    fireEvent.keyDown(trigger, { key: "Escape", code: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps Escape working when reopening Details with I removes the focused button", async () => {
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
            width = inspectorOpen ? 1000 : 92;
            setInspectorOpen(!inspectorOpen);
            fireEvent.resize(window);
          }}
          onClose={close}
        />
      );
    }
    render(<Fixture />);
    fireEvent.keyDown(screen.getByRole("region", { name: "原图查看器" }), { key: "i", code: "KeyI" });
    const details = await screen.findByRole("button", { name: /^显示详情/ });
    details.focus();
    fireEvent.keyDown(details, { key: "i", code: "KeyI" });
    expect(details.isConnected).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "原图查看器" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape", code: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("removes the toolbar when the workspace is hidden and restores it when shown", () => {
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
    expect(screen.getByRole("button", { name: "更多工具" }).closest(".viewer-bar")).not.toBeNull();
    rerender(fixture(true));
    fireEvent.resize(window);
    expect(screen.queryByRole("button", { name: "更多工具" })).toBeNull();
    expect(document.body.querySelector(":scope > .viewer-tools")).toBeNull();
    rerender(fixture(false));
    fireEvent.resize(window);
    expect(screen.getByRole("button", { name: "更多工具" }).closest(".viewer-bar")).not.toBeNull();
  });

  it("640px 窗口展开侧栏后，翻转和黑白同时开启也留在顶行", async () => {
    narrowStage(320);
    render(<Viewer libraryId="L1" card={card} position={{ index: 1, total: 3 }} onClose={() => {}} />);
    const root = screen.getByRole("region", { name: "原图查看器" });
    for (const key of ["h", "g"]) fireEvent.keyDown(root, { key });
    const bar = within(root.querySelector("header")!);
    for (const name of [/^水平翻转/, /^黑白预览/])
      expect(bar.getByRole("button", { name, pressed: true })).toBeTruthy();
    fireEvent.click(bar.getByRole("button", { name: "更多工具" }));
    const menu = await screen.findByRole("menu", { name: "更多工具" });
    expect(within(menu).queryByRole("menuitemcheckbox", { name: /^(水平翻转|黑白预览)/ })).toBeNull();
    expect(bar.getByRole("button", { name: "下一张" })).toBeTruthy();
  });

  it.each(["上一张", "下一张", "放大", "返回图片墙", "只看画"])("缩窄窗口收起%s后，查看器仍接住翻页和 Esc", (name) => {
    let width = 1200;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    const close = vi.fn(),
      step = vi.fn();
    render(<Viewer libraryId="L1" card={card} onClose={close} onStep={step} position={{ index: 1, total: 3 }} />);
    const button = screen.getByRole("button", { name });
    button.focus();
    width = 180;
    fireEvent.resize(window);
    expect(button.isConnected).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "原图查看器" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(step).toHaveBeenCalledWith(1);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("200% 浮动详情旁 96px 宽仍能直接翻页并读到序号", () => {
    narrowStage(96);
    const step = vi.fn();
    render(
      <Viewer
        libraryId="L1"
        inspectorOpen
        card={card}
        position={{ index: 1, total: 3 }}
        onStep={step}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("2 / 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "上一张" }));
    fireEvent.click(screen.getByRole("button", { name: "下一张" }));
    expect(step.mock.calls).toEqual([[-1], [1]]);
    expect(screen.getByRole("button", { name: "更多工具" })).toBeTruthy();
  });

  it("offers all four Background swatches in the narrow Dock's overflow", async () => {
    narrowStage(400);
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "更多工具" }));
    const menu = await screen.findByRole("menu", { name: "更多工具" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "背景" }));
    const checker = await screen.findByRole("menuitemradio", { name: "棋盘格" });
    expect(within(await screen.findByRole("menu", { name: "背景" })).getAllByRole("menuitemradio")).toHaveLength(4);
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    const capture = vi.spyOn(stage, "setPointerCapture");
    fireEvent.pointerDown(checker, { pointerId: 1, button: 0 });
    expect(capture).not.toHaveBeenCalled();
    fireEvent.pointerUp(checker, { pointerId: 1 });
    fireEvent.click(checker);
    await waitFor(() => expect(stage.dataset.background).toBe("checker"));
  });
});
