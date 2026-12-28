import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { fakeBackend, shellSettings } from "../test/backend";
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

const events = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name, callback) => {
    events.set(name, callback);
    return () => events.delete(name);
  }),
}));

// JSDOM 不做布局；原生冒烟另用 getBoundingClientRect 检查最终设备像素位置。
/** The crop dock reads the selection size in original pixels (design/ui-system/README.md, Dock 读数). */
const cropReadout = (size: string) => {
  const bar = screen.getByRole("toolbar", { name: "框选" });
  expect(within(bar).getByText(size)).toBeTruthy();
  expect(within(bar).getByText("原始像素")).toBeTruthy();
  return bar;
};

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.5 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("从查看器钉到桌面（#65）", () => {
  const card = { id: "a", width: 800, height: 600, thumbnail: "", adult: false };
  let backend: ReturnType<typeof fakeBackend.typed>;
  beforeEach(() => {
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 800));
    backend = fakeBackend.typed({ image: (args) => testImageDetail(args.imageId), pin_reference: null });
  });
  const pins = () => backend.calls("pin_reference").map((c) => c.args);

  it("Shift+拖动按原图像素框出局部，缩放时边界不变，Enter 钉住", async () => {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    // 适应窗口：800×600 的图居中在 1000×800 的舞台上，左上角 (100, 100)，一个 CSS 像素一个原图像素。
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 110, clientY: 110, button: 0, shiftKey: true });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 310, clientY: 210 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    expect(cropReadout("200 × 100")).toBeTruthy();

    fireEvent.keyDown(stage, { key: "=" });
    expect(cropReadout("200 × 100")).toBeTruthy();
    expect(screen.getByLabelText("选区").style.width).toBe("250px");
    fireEvent.click(screen.getByRole("button", { name: /^适应窗口/ }));

    await act(async () => {
      fireEvent.keyDown(stage, { key: "Enter" });
    });
    expect(pins()).toEqual([
      {
        libraryId: "L1",
        imageId: "a",
        crop: { x: 10, y: 10, width: 200, height: 100 },
        shown: { x: 110, y: 110, width: 200, height: 100 },
      },
    ]);
    expect((await screen.findByText("已钉住局部")).closest(".sr-only")).toBeTruthy();
    expect(screen.queryByLabelText("选区")).toBeNull();
  });

  it("钉住整图；框选模式下普通拖动也框选；Esc 先清除选区再返回图片墙", async () => {
    const close = vi.fn();
    render(<Viewer libraryId="L1" card={card} onClose={close} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^钉住整图/ }));
    });
    expect(pins()).toEqual([
      { libraryId: "L1", imageId: "a", crop: null, shown: { x: 100, y: 100, width: 800, height: 600 } },
    ]);

    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    fireEvent.click(screen.getByRole("button", { name: /^框选局部/ }));
    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 140, clientY: 130 });
    fireEvent.pointerUp(stage, { pointerId: 2 });
    expect(cropReadout("40 × 30")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^框选局部/ }).getAttribute("aria-pressed")).toBe("false");

    fireEvent.keyDown(stage, { key: "Escape" });
    expect(screen.queryByLabelText("选区")).toBeNull();
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("框选工具持有焦点时连续 Esc 依次取消框选、退出只看画、返回墙", () => {
    const close = vi.fn();
    render(<Viewer libraryId="L1" card={card} onClose={close} />);
    const root = screen.getByRole("region", { name: "原图查看器" });
    fireEvent.keyDown(root, { key: "f" });
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 110, clientY: 110, button: 0, shiftKey: true });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 310, clientY: 210 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    within(cropReadout("200 × 100")).getByRole("button", { name: "重选" }).focus();
    const escape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    escape();
    expect(screen.queryByLabelText("选区")).toBeNull();
    expect(document.activeElement).toBe(root);
    expect(root.hasAttribute("data-focus")).toBe(true);
    escape();
    expect(root.hasAttribute("data-focus")).toBe(false);
    expect(close).not.toHaveBeenCalled();
    escape();
    expect(close).toHaveBeenCalledOnce();
  });

  it("点工具后拖动，Enter 钉住所框的局部。重新框到图外时不能再钉上一次的局部", async () => {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    const tool = screen.getByRole("button", { name: /^框选局部/ });
    tool.focus();
    fireEvent.click(tool);
    const drag = async (x: number, shiftKey: boolean) => {
      fireEvent.pointerDown(stage, { pointerId: 1, clientX: x, clientY: 110, button: 0, shiftKey });
      fireEvent.pointerMove(stage, { pointerId: 1, clientX: x + 60, clientY: 150 });
      fireEvent.pointerUp(stage, { pointerId: 1 });
      await act(async () => {
        fireEvent.keyDown(document.activeElement!, { key: "Enter" });
      });
    };
    await drag(110, false);
    expect(pins()).toMatchObject([{ imageId: "a", crop: { x: 10, y: 10, width: 60, height: 40 } }]);
    await drag(10, true);
    expect(screen.queryByLabelText("选区")).toBeNull();
    expect(pins()).toHaveLength(1);
  });

  it("钉住时防连按，失败后可以重试，迟到的成功不清掉新选区", async () => {
    let pending = Promise.withResolvers<null>();
    backend.on("pin_reference", () => pending.promise);
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    const drag = (x: number) => {
      fireEvent.pointerDown(stage, { pointerId: 1, clientX: 110, clientY: 110, button: 0, shiftKey: true });
      fireEvent.pointerMove(stage, { pointerId: 1, clientX: x, clientY: 160 });
      fireEvent.pointerUp(stage, { pointerId: 1 });
    };
    const enter = () => fireEvent.keyDown(stage, { key: "Enter" });
    drag(170);
    enter();
    enter();
    expect(pins()).toHaveLength(1);
    await act(async () => pending.reject({ code: "io" }));
    pending = Promise.withResolvers<null>();
    expect(cropReadout("60 × 50")).toBeTruthy();
    enter();
    expect(pins()).toHaveLength(2);
    drag(200);
    await act(async () => pending.resolve(null));
    expect(cropReadout("90 × 50")).toBeTruthy();
  });

  it("positions the selection dock beside the crop", () => {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;

    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 110, clientY: 650, button: 0, shiftKey: true });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 150, clientY: 690 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    const selectionDock = cropReadout("40 × 40").parentElement!;
    expect(selectionDock.style.top).toBe("704px");
  });

  it.each([
    ["L1", "b"],
    ["L2", "a"],
  ])("换到同尺寸来源 %s/%s 后，旧选区不可钉住，新框选引用新来源", async (libraryId, imageId) => {
    const { rerender } = render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    let image = screen.getByAltText("正在查看的参考图");
    fireEvent.load(image);
    const stage = image.parentElement!;
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 110, clientY: 110, button: 0, shiftKey: true });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 310, clientY: 210 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    cropReadout("200 × 100");

    rerender(<Viewer libraryId={libraryId} card={{ ...card, id: imageId }} onClose={() => {}} />);
    image = screen.getByAltText("正在查看的参考图");
    fireEvent.load(image);
    expect(screen.queryByLabelText("选区")).toBeNull();
    expect(screen.queryByRole("button", { name: /^钉住局部/ })).toBeNull();
    fireEvent.keyDown(stage, { key: "Enter" });
    expect(pins()).toEqual([]);

    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 100, clientY: 100, button: 0, shiftKey: true });
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 150, clientY: 120 });
    fireEvent.pointerUp(stage, { pointerId: 2 });
    await act(async () => {
      fireEvent.keyDown(stage, { key: "Enter" });
    });
    expect(pins()).toEqual([
      {
        libraryId,
        imageId,
        crop: { x: 0, y: 0, width: 50, height: 20 },
        shown: { x: 100, y: 100, width: 50, height: 20 },
      },
    ]);
  });
});

describe("查看器程序配置", () => {
  const card = { id: "background", width: 800, height: 600, thumbnail: "", adult: false };
  afterEach(() => {
    localStorage.clear();
  });

  it("已恢复的背景优先于本机缓存；打开查看器不写设置，选一次背景恰好写一次", async () => {
    localStorage.setItem("kinshoko.viewer.background", "dark");
    const writes: unknown[] = [];
    fakeBackend.typed({
      shell_settings: shellSettings({ viewerBackground: "light" }),
      change_setting: (args) => {
        if (args.change.kind !== "viewerBackground") throw new Error(`unexpected setting ${args.change.kind}`);
        writes.push({ background: args.change.background });
        return shellSettings({ viewerBackground: args.change.background });
      },
    });
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "更多工具" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "背景" }));
    const grounds = await screen.findByRole("menu", { name: "背景" });
    await waitFor(() =>
      expect(within(grounds).getByRole("menuitemradio", { name: "浅灰", checked: true })).toBeTruthy(),
    );
    expect(writes).toEqual([]);
    expect(localStorage.getItem("kinshoko.viewer.background")).toBe("light");
    fireEvent.click(within(grounds).getByRole("menuitemradio", { name: "棋盘格" }));
    await waitFor(() => expect(writes).toEqual([{ background: "checker" }]));
    expect(screen.getByAltText("正在查看的参考图").parentElement!.dataset.background).toBe("checker");
  });

  it("首次读取程序配置失败时不把旧缓存写回", async () => {
    localStorage.setItem("kinshoko.viewer.background", "dark");
    const writes: unknown[] = [];
    fakeBackend.typed({
      shell_settings: () => {
        throw new Error("temporarily unavailable");
      },
      change_setting: (args) => {
        if (args.change.kind !== "viewerBackground") throw new Error(`unexpected setting ${args.change.kind}`);
        writes.push({ background: args.change.background });
        return shellSettings({ viewerBackground: args.change.background });
      },
    });
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    await act(async () => {});
    expect(writes).toEqual([]);
  });
});

describe("查看器标题行与 dock（#98）", () => {
  const card = { id: "a", width: 800, height: 600, thumbnail: "", adult: false };
  let backend: ReturnType<typeof fakeBackend.typed>;
  beforeEach(() => {
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 800));
    backend = fakeBackend.typed({
      image: { ...testImageDetail("a"), originalName: "晨光练习_04.png" },
      pin_reference: null,
    });
  });
  const pins = () => backend.calls("pin_reference").map((c) => c.args);

  it("标题行有返回、文件名、序号、上一张 / 下一张；窗口控件留在顶栏或详情侧栏（#179）", async () => {
    const step = vi.fn();
    const close = vi.fn();
    render(<Viewer libraryId="L1" card={card} onClose={close} position={{ index: 11, total: 86 }} onStep={step} />);
    const header = screen.getByRole("banner");
    expect(await within(header).findByText("晨光练习_04.png")).toBeTruthy();
    expect(within(header).getByText("12 / 86")).toBeTruthy();
    for (const name of ["最小化", "最大化", "关闭"])
      expect(within(header).queryByRole("button", { name })).not.toBeNull();
    fireEvent.click(within(header).getByRole("button", { name: "上一张" }));
    fireEvent.click(within(header).getByRole("button", { name: "下一张" }));
    expect(step.mock.calls).toEqual([[-1], [1]]);
    fireEvent.click(within(header).getByRole("button", { name: "返回图片墙" }));
    expect(close).toHaveBeenCalledOnce();
  });

  it("首尾两张禁用越界方向；← / → 也翻页，但 dock 内的方向键只移动焦点", () => {
    const step = vi.fn();
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} position={{ index: 0, total: 2 }} onStep={step} />);
    expect((screen.getByRole("button", { name: "上一张" }) as HTMLButtonElement).disabled).toBe(true);
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    fireEvent.keyDown(stage, { key: "ArrowLeft" });
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    expect(step.mock.calls).toEqual([[1]]);
    fireEvent.keyDown(screen.getByRole("button", { name: /^水平翻转/ }), { key: "ArrowRight" });
    expect(step.mock.calls).toEqual([[1]]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^黑白预览/ }));
  });

  it("dock 不提示全局 F1；截图改绑后送达页面的 F1 仍能切换框选", async () => {
    render(<Viewer libraryId="L1" card={card} onClose={() => {}} />);
    const dock = screen.getByRole("toolbar", { name: "查看工具" });
    const names = within(dock)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["水平翻转，H", "黑白预览，G", "钉住整图，P", "框选局部", "更多工具"]);
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    const pressed = (name: RegExp) => screen.getByRole("button", { name }).getAttribute("aria-pressed");
    fireEvent.keyDown(stage, { key: "1" });
    expect(screen.getByLabelText("缩放比例").textContent).toBe("100%");
    expect(screen.getByRole("button", { name: "适应窗口" })).toBeTruthy();
    fireEvent.keyDown(stage, { key: "0" });
    expect(screen.getByRole("button", { name: "原始像素" })).toBeTruthy();
    fireEvent.keyDown(stage, { key: "F1" });
    expect(pressed(/^框选局部/)).toBe("true");
    fireEvent.keyDown(stage, { key: "F1" });
    expect(pressed(/^框选局部/)).toBe("false");
    await act(async () => {
      fireEvent.keyDown(stage, { key: "p" });
    });
    expect(pins()).toEqual([
      { libraryId: "L1", imageId: "a", crop: null, shown: { x: 100, y: 100, width: 800, height: 600 } },
    ]);
    expect((await screen.findByText("已钉住整图")).closest(".sr-only")).toBeTruthy();
  });

  it("I 键、顶行的“显示详情”与“更多”里的“隐藏详情”显示或隐藏旁边的详情侧栏（#179）；查看器自己没有信息浮层", async () => {
    const toggle = vi.fn();
    const view = render(
      <Viewer libraryId="L1" card={card} onClose={() => {}} inspectorOpen={false} onToggleInspector={toggle} />,
    );
    fireEvent.keyDown(screen.getByAltText("正在查看的参考图").parentElement!, { key: "i" });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: "图片信息" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^显示详情/ }));
    expect(toggle).toHaveBeenCalledTimes(2);
    view.rerender(<Viewer libraryId="L1" card={card} onClose={() => {}} inspectorOpen onToggleInspector={toggle} />);
    expect(screen.queryByRole("button", { name: "显示详情" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "更多工具" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^隐藏详情/ }));
    expect(toggle).toHaveBeenCalledTimes(3);
    // 文件名在标题行，缩放比例在工具栏。
    expect(await screen.findByText("晨光练习_04.png")).toBeTruthy();
    expect(screen.getByLabelText("缩放比例").textContent).toMatch(/%$/);
  });

  it("框选 dock：钉住局部是主操作，重选清掉选区并重新框选，取消只清选区", async () => {
    const close = vi.fn();
    render(<Viewer libraryId="L1" card={card} onClose={close} />);
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    const drag = (id: number, x1: number, y1: number) => {
      fireEvent.pointerDown(stage, { pointerId: id, clientX: 110, clientY: 110, button: 0, shiftKey: true });
      fireEvent.pointerMove(stage, { pointerId: id, clientX: x1, clientY: y1 });
      fireEvent.pointerUp(stage, { pointerId: id });
    };
    drag(1, 310, 210);
    const bar = cropReadout("200 × 100");
    expect(
      within(bar)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["钉住局部，Enter", "重选", "取消，Esc"]);
    expect(within(bar).getByRole("button", { name: /^钉住局部/ }).className).toContain("is-primary");
    expect(within(bar).getByRole("button", { name: /^取消/ }).className).toContain("is-danger");

    fireEvent.click(within(bar).getByRole("button", { name: "重选" }));
    expect(screen.queryByLabelText("选区")).toBeNull();
    expect(screen.getByRole("button", { name: /^框选局部/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 150, clientY: 120 });
    fireEvent.pointerUp(stage, { pointerId: 2 });
    cropReadout("50 × 20");

    await act(async () => {
      fireEvent.click(within(screen.getByRole("toolbar", { name: "框选" })).getByRole("button", { name: /^钉住局部/ }));
    });
    expect(pins()).toEqual([
      {
        libraryId: "L1",
        imageId: "a",
        crop: { x: 0, y: 0, width: 50, height: 20 },
        shown: { x: 100, y: 100, width: 50, height: 20 },
      },
    ]);

    expect(screen.queryByRole("toolbar", { name: "框选" })).toBeNull();
    drag(3, 190, 150);
    fireEvent.click(within(screen.getByRole("toolbar", { name: "框选" })).getByRole("button", { name: /^取消/ }));
    expect(screen.queryByLabelText("选区")).toBeNull();
    expect(close).not.toHaveBeenCalled();
  });
});

describe("从图片墙进入框选（#102 右键“框选局部钉住”）", () => {
  it("startCrop 时打开即在框选模式，换到下一张后不再自动框选", () => {
    fakeBackend.typed({ image: (args) => testImageDetail(args.imageId) });
    const card = (id: string) => ({ id, width: 400, height: 300, thumbnail: "", adult: false });
    const { rerender } = render(<Viewer libraryId="L1" card={card("a")} startCrop onClose={() => {}} />);
    const pressed = () => screen.getByRole("button", { name: /^框选局部/ }).getAttribute("aria-pressed");
    expect(pressed()).toBe("true");
    rerender(<Viewer libraryId="L1" card={card("b")} startCrop onClose={() => {}} />);
    expect(pressed()).toBe("false");
  });
});
