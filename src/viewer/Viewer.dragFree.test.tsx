import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { fakeBackend } from "../test/backend";
import { Viewer } from "./Viewer";
import { defaultCropRegion, moveCropRegion, resizeCropRegion } from "./crop";
import type { ImageDetail } from "../bindings/ImageDetail";

const testImageDetail = (id = "img"): ImageDetail => ({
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

const events = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name, callback) => {
    events.set(name, callback);
    return () => events.delete(name);
  }),
}));

describe("crop helpers", () => {
  it("creates, moves, and resizes a crop region within image bounds", () => {
    const img = { width: 800, height: 600 };
    const viewport = { width: 1000, height: 800 };
    const shown = { left: 100, top: 100, width: 800, height: 600 };
    const initial = defaultCropRegion(viewport, shown, img);
    expect(initial).toEqual({ x: 200, y: 150, width: 400, height: 300 });
    expect(moveCropRegion(initial, 16, -20, img)).toEqual({ x: 216, y: 130, width: 400, height: 300 });
    expect(moveCropRegion(initial, -1000, 1000, img)).toEqual({ x: 0, y: 300, width: 400, height: 300 });
    expect(resizeCropRegion(initial, 16, -16, img)).toEqual({ x: 200, y: 150, width: 416, height: 284 });
    expect(resizeCropRegion(initial, -1000, -1000, img)).toEqual({ x: 200, y: 150, width: 4, height: 4 });
    expect(resizeCropRegion(initial, 5000, 5000, img)).toEqual({ x: 200, y: 150, width: 600, height: 450 });
  });
});

describe("查看器无需拖动平移与裁切（键盘与单击替代）", () => {
  const exactCard = { id: "b", width: 800, height: 600, thumbnail: "", adult: false };
  let backend: ReturnType<typeof fakeBackend.typed>;

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 800));
    mockConvertFileSrc("windows");
    backend = fakeBackend.typed({
      image: (args) => testImageDetail(args.imageId),
      copy_reference_image: null,
      pin_reference: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("放大后可通过 W/A/S/D、Alt+方向键及工具栏平移画面抽屉平移并复位，未放大时不显示平移按钮", () => {
    render(<Viewer libraryId="L1" card={exactCard} onClose={() => {}} />);
    const viewer = screen.getByRole("region", { name: "原图查看器" });
    const img = () => screen.getByAltText("正在查看的参考图");

    // 适应窗口态（800×600 在 1000×800 中）不可平移，不显示“平移画面”按钮
    expect(screen.queryByRole("button", { name: "平移画面" })).toBeNull();

    // 放大到 200%（1600×1200 > 1000×800），可平移
    fireEvent.keyDown(viewer, { key: "=" });
    fireEvent.keyDown(viewer, { key: "=" });
    fireEvent.keyDown(viewer, { key: "=" });
    expect(screen.getByRole("button", { name: "平移画面" })).toBeTruthy();

    const beforeTransform = img().style.transform;
    // Alt+ArrowRight 视口右移，画面向左偏移
    fireEvent.keyDown(viewer, { key: "ArrowRight", altKey: true });
    const afterAltRight = img().style.transform;
    expect(afterAltRight).not.toBe(beforeTransform);

    // W 键视口上移，画面向下偏移
    fireEvent.keyDown(viewer, { key: "w" });
    const afterW = img().style.transform;
    expect(afterW).not.toBe(afterAltRight);

    // 单击“平移画面”抽屉按钮，用单击平移与适应窗口复位
    fireEvent.click(screen.getByRole("button", { name: "平移画面" }));
    fireEvent.click(screen.getByRole("button", { name: "向右平移" }));
    const afterTrayPan = img().style.transform;
    expect(afterTrayPan).not.toBe(afterW);

    fireEvent.click(screen.getByRole("button", { name: "适应窗口" }));
    expect(screen.queryByRole("button", { name: "平移画面" })).toBeNull();
  });

  it("框选钉图支持纯键盘建框、方向键移动、Shift+方向键改尺寸并 Enter 钉住", async () => {
    render(<Viewer libraryId="L1" card={exactCard} onClose={() => {}} startCrop />);
    const viewer = screen.getByRole("region", { name: "原图查看器" });
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;

    // 按 Space 创建居中默认选区 (200, 150, 400, 300)
    fireEvent.keyDown(viewer, { key: " " });
    const cropDock = screen.getByRole("toolbar", { name: "框选" });
    expect(within(cropDock).getByText("400 × 300")).toBeTruthy();

    // 方向键移动、Shift+方向键调整大小
    fireEvent.keyDown(viewer, { key: "ArrowRight" });
    fireEvent.keyDown(viewer, { key: "ArrowDown" });
    fireEvent.keyDown(viewer, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(viewer, { key: "ArrowDown", shiftKey: true });
    expect(within(cropDock).getByText("416 × 316")).toBeTruthy();

    await act(async () => {
      fireEvent.keyDown(stage, { key: "Enter" });
    });
    expect(backend.calls("pin_reference").at(-1)?.args).toMatchObject({
      libraryId: "L1",
      imageId: "b",
      crop: { x: 216, y: 166, width: 416, height: 316 },
    });
  });

  it("框选钉图支持两次单击设角点、Esc 取消待定角点，以及单击居中选区与调整选区抽屉", async () => {
    render(<Viewer libraryId="L1" card={exactCard} onClose={() => {}} startCrop />);
    const viewer = screen.getByRole("region", { name: "原图查看器" });
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;

    // 图像居中在 (100, 100, 800, 600)。第一次单击 (200, 200) 设第一角点
    fireEvent.pointerDown(stage, { pointerId: 1, button: 0, clientX: 200, clientY: 200 });
    fireEvent.pointerUp(stage, { pointerId: 1, button: 0, clientX: 200, clientY: 200 });
    expect(stage.querySelector(".viewer-crop-corner")).toBeTruthy();

    // Esc 清除第一角点，仍留在框选模式
    fireEvent.keyDown(viewer, { key: "Escape" });
    expect(stage.querySelector(".viewer-crop-corner")).toBeNull();
    expect(screen.getByRole("button", { name: "居中选区" })).toBeTruthy();

    // 两次单击 (200, 200) 和 (400, 350) → 原图 (100, 100, 200, 150)
    fireEvent.pointerDown(stage, { pointerId: 2, button: 0, clientX: 200, clientY: 200 });
    fireEvent.pointerUp(stage, { pointerId: 2, button: 0, clientX: 200, clientY: 200 });
    fireEvent.pointerDown(stage, { pointerId: 3, button: 0, clientX: 400, clientY: 350 });
    fireEvent.pointerUp(stage, { pointerId: 3, button: 0, clientX: 400, clientY: 350 });

    const cropDock = screen.getByRole("toolbar", { name: "框选" });
    expect(within(cropDock).getByText("200 × 150")).toBeTruthy();

    // 打开“调整选区”抽屉并用单击微调
    fireEvent.click(within(cropDock).getByRole("button", { name: "调整选区" }));
    fireEvent.click(screen.getByRole("button", { name: "选区右移" }));
    fireEvent.click(screen.getByRole("button", { name: "加宽选区" }));
    expect(within(cropDock).getByText("216 × 150")).toBeTruthy();

    await act(async () => {
      fireEvent.click(within(cropDock).getByRole("button", { name: /^钉住/ }));
    });
    expect(backend.calls("pin_reference").at(-1)?.args).toMatchObject({
      libraryId: "L1",
      imageId: "b",
      crop: { x: 116, y: 100, width: 216, height: 150 },
    });
  });
});
