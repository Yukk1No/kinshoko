import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { BrowserCard } from "../wall/wallShared";
import { Viewer } from "./Viewer";
import { ViewerLayer } from "./ViewerLayer";
import { wallTiles } from "./tileAnchor";
import { setMedia } from "../test/platform";
import { fakeBackend } from "../test/backend";

// 黑白预览与开合过渡（#449）：飞行图代替原图期间，要跟着这次查看的黑白状态。
// 原图读完之前飞行图一直顶着，所以这里不用按时长去赶动画。
const makeCard = (id: string) =>
  ({ id, libraryId: "L1", imageId: id, width: 1000, height: 800, adult: false, thumbnail: "" }) as BrowserCard;

function Harness() {
  const [viewing, setViewing] = useState<BrowserCard | null>(null);
  const host = useRef<HTMLDivElement>(null);
  return (
    <div ref={host}>
      <div data-wall-scroller="">
        {["a", "b"].map((id) => (
          <div key={id} className="card" data-wall-item={id} data-rect="10,20,100,80">
            <img src={`thumb://${id}`} />
          </div>
        ))}
      </div>
      {["a", "b"].map((id) => (
        <button key={id} onClick={() => setViewing(makeCard(id))}>{`open-${id}`}</button>
      ))}
      <ViewerLayer opened={viewing} locate={wallTiles(() => host.current)}>
        {(card) => <Viewer libraryId="L1" card={card} onClose={() => setViewing(null)} />}
      </ViewerLayer>
    </div>
  );
}

const flier = () => document.querySelector<HTMLElement>(".viewer-flier");
const view = () => document.querySelector<HTMLElement>(".viewer")!;
const open = (id: string) => fireEvent.click(screen.getByText(`open-${id}`));
const press = (key: string) => fireEvent.keyDown(view(), { key });
const flierGray = () => flier()!.hasAttribute("data-grayscale");

beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(80);
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const rect = this.dataset.rect?.split(",").map(Number);
    return rect ? new DOMRect(rect[0], rect[1], rect[2], rect[3]) : new DOMRect(0, 0, 1000, 800);
  });
  mockConvertFileSrc("windows");
  fakeBackend.typed({ image: () => new Promise(() => {}) });
});
afterEach(() => vi.restoreAllMocks());

describe("飞行图跟着黑白预览", () => {
  it("飞行中按 G 飞行图立刻变黑白，再按一次回彩色", () => {
    render(<Harness />);
    open("a");
    expect(flierGray()).toBe(false);
    press("g");
    expect(flierGray()).toBe(true);
    press("g");
    expect(flierGray()).toBe(false);
  });

  it("黑白时返回，飞回的图保持黑白；重开和换一张从彩色开始", async () => {
    render(<Harness />);
    open("a");
    press("g");
    fireEvent.click(view().querySelector(".viewer-back")!);
    // 返回当下就进入飞回；不用 waitFor，飞回可能在它返回之前就播完。
    expect(view().dataset.flight).toBe("land");
    expect(flierGray()).toBe(true);
    open("a");
    await waitFor(() => expect(flier()).not.toBeNull());
    expect(flierGray()).toBe(false);
    expect(document.querySelector("[data-grayscale]")).toBeNull();
    press("g");
    open("b");
    expect(document.querySelector("[data-grayscale]")).toBeNull();
  });

  it("翻转并存；减弱动画时没有飞行图，原图照样黑白", async () => {
    const first = render(<Harness />);
    open("a");
    press("h");
    press("g");
    expect(flierGray()).toBe(true);
    expect(screen.getByAltText("正在查看的参考图").getAttribute("data-flipped")).toBe("true");
    first.unmount();
    setMedia("(prefers-reduced-motion: reduce)", true);
    render(<Harness />);
    open("a");
    press("g");
    expect(flier()).toBeNull();
    await act(async () => {});
    expect(screen.getByAltText("正在查看的参考图").hasAttribute("data-grayscale")).toBe(true);
  });
});
