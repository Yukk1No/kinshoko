import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { Viewer } from "./Viewer";

const events = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name, callback) => {
    events.set(name, callback);
    return () => events.delete(name);
  }),
}));

/** 图片读完：派发 load，再等 decode() 的那一拍，查看器才换上这张图。 */
const decoded = async (image: HTMLElement) => {
  fireEvent.load(image);
  await act(async () => {});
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

/** 换图时位图状态随图重置（#323）：上一张的事件不改这张图，缩放约束按新图重新生效。 */
describe("查看器换图", () => {
  it("原始像素下平移后，同尺寸换图保留对比位置，切到视口外的小图才回中", () => {
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    const view = (id: string, width: number, height: number) => (
      <Viewer libraryId="L1" card={{ id, width, height, adult: false }} onClose={() => {}} />
    );
    const { rerender } = render(view("a", 4000, 3000));
    fireEvent.click(screen.getByRole("button", { name: /^原始像素/ }));
    const image = () => screen.getByAltText("正在查看的参考图");
    const stage = image().parentElement!;
    fireEvent.pointerDown(stage, { pointerId: 1, button: 0, clientX: 100, clientY: 300 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 900, clientY: 350 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    rerender(view("b", 4000, 3000));
    expect(image().style.transform).toBe("translate(-700px, -1050px)");
    rerender(view("c", 200, 100));
    expect(image().style.transform).toBe("translate(400px, 350px)");
    rerender(view("d", 4000, 3000));
    expect(image().style.width).toBe("4000px");
    expect(image().style.transform).toBe("translate(-1500px, -1100px)");
  });

  it("详情栏挤窄舞台时保留有效偏移，只剩一线时回中，收起后不恢复旧偏移", () => {
    render(<Viewer libraryId="L1" card={{ id: "a", width: 300, height: 150, adult: false }} onClose={() => {}} />);
    const image = screen.getByAltText("正在查看的参考图");
    const stage = image.parentElement!;
    const resize = (width: number) => {
      Object.defineProperty(stage, "clientWidth", { configurable: true, value: width });
      fireEvent.resize(window);
    };
    fireEvent.pointerDown(stage, { pointerId: 1, button: 0, clientX: 100, clientY: 300 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 498, clientY: 300 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    resize(800);
    expect(image.style.transform).toBe("translate(698px, 350px)");
    resize(600);
    expect(image.style.transform).toBe("translate(200px, 350px)");
    resize(1000);
    expect(image.style.transform).toBe("translate(400px, 350px)");
  });

  it("缩放中换图之后再缩放，仍停手 120 ms 才换来源，同一时刻只等一张", async () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <Viewer
        libraryId="L1"
        card={{ id: "a", width: 6000, height: 4000, thumbnail: "", adult: false }}
        onClose={() => {}}
      />,
    );
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    await decoded(screen.getByAltText("正在查看的参考图"));
    fireEvent.wheel(stage, { deltaY: 100, clientX: 500, clientY: 400 });
    act(() => vi.advanceTimersByTime(200));
    await decoded(screen.getByAltText("正在查看的参考图"));
    rerender(
      <Viewer
        libraryId="L1"
        card={{ id: "b", width: 6000, height: 4000, thumbnail: "", adult: false }}
        onClose={() => {}}
      />,
    );
    await decoded(screen.getByAltText("正在查看的参考图"));
    const src = () => screen.getByAltText("正在查看的参考图").getAttribute("src");
    const settled = src();
    fireEvent.wheel(stage, { deltaY: 100, clientX: 500, clientY: 400 });
    expect(src()).toBe(settled);
    act(() => vi.advanceTimersByTime(200));
    const first = src();
    expect(first).not.toBe(settled);
    fireEvent.wheel(stage, { deltaY: 100, clientX: 500, clientY: 400 });
    act(() => vi.advanceTimersByTime(200));
    expect(src()).toBe(first);
  });
  it("换图后上一张迟到的解码完成不改这张图：仍在读取，没有替身，没有错误", async () => {
    let finishDecode = () => {};
    vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishDecode = resolve;
        }),
    );
    const { rerender } = render(
      <Viewer
        libraryId="L1"
        card={{ id: "a", width: 2400, height: 1600, thumbnail: "", adult: false }}
        onClose={() => {}}
      />,
    );
    const stage = screen.getByAltText("正在查看的参考图").parentElement!;
    fireEvent.load(screen.getByAltText("正在查看的参考图"));
    rerender(
      <Viewer
        libraryId="L1"
        card={{ id: "b", width: 2400, height: 1600, thumbnail: "", adult: false }}
        onClose={() => {}}
      />,
    );
    await act(async () => finishDecode());
    const next = screen.getByAltText("正在查看的参考图");
    expect(next.getAttribute("src")).toBe("http://thumb.localhost/L1/b/fit-1500");
    expect(next.style.visibility).toBe("hidden");
    expect(screen.getByText("正在读取参考图…")).toBeTruthy();
    expect(stage.querySelector("img.viewer-stand-in")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
