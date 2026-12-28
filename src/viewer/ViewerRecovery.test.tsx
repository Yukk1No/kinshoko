// 查看器在缩略图还飞着的时候出错：飞行元素盖在查看器上面，不收掉就挡住恢复界面的按钮。
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { useRef, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetErrorLogForTest } from "../runLog";
import { fakeBackend } from "../test/backend";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { wallTiles } from "./tileAnchor";
import { ViewerLayer } from "./ViewerLayer";
import { ViewerRecovery } from "./ViewerRecovery";
import { useViewerTransition } from "./viewerTransition";

const broken = { now: false };

/** 查看器的替身：报告图的位置（飞行元素据此起飞），原图一直没读完。 */
function Body() {
  const transition = useViewerTransition()!;
  const { onPlaced } = transition;
  if (broken.now) throw new Error("viewer crash");
  return (
    <section
      className="viewer"
      data-flight={transition.attr}
      data-hide={transition.hideImage}
      ref={(node) => {
        if (node) onPlaced({ rect: { x: 0, y: 0, width: 800, height: 600 }, src: null, settled: false });
      }}
    />
  );
}

function Harness() {
  const [viewing, setViewing] = useState<{ id: string } | null>(null);
  const [, redraw] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  return (
    <div ref={host}>
      <div data-wall-scroller="">
        <div className="card" data-id="a" data-wall-item="a">
          <img src="thumb://a" alt="" />
        </div>
      </div>
      <button type="button" onClick={() => setViewing({ id: "a" })}>
        打开
      </button>
      <button type="button" onClick={() => redraw((n) => n + 1)}>
        重画
      </button>
      <ViewerLayer opened={viewing} locate={wallTiles(() => host.current)}>
        {() => (
          <ErrorBoundary
            surface="library-viewer"
            fallback={({ retry }) => <ViewerRecovery retry={retry} onClose={() => setViewing(null)} />}
          >
            <Body />
          </ErrorBoundary>
        )}
      </ViewerLayer>
    </div>
  );
}

const flier = () => document.querySelector(".viewer-flier");
const hiddenTile = () => document.querySelector("[data-flying]");

beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(80);
  broken.now = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 80));
  mockConvertFileSrc("windows");
  fakeBackend.typed({ log_frontend: null });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetErrorLogForTest();
});

it("飞到一半、原图还没读完就出错：收掉飞行的图，格子回来，重试后直接显示查看器", async () => {
  render(<Harness />);
  fireEvent.click(screen.getByText("打开"));
  await waitFor(() => expect(flier()).not.toBeNull());
  expect(hiddenTile()).not.toBeNull();

  broken.now = true;
  fireEvent.click(screen.getByText("重画"));
  expect(await screen.findByRole("alert", { name: "无法显示图片" })).toBeTruthy();
  expect(flier()).toBeNull();
  expect(hiddenTile()).toBeNull();
  expect(document.querySelector(".viewer-flight")!.hasAttribute("data-dim")).toBe(false);

  broken.now = false;
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  const viewer = document.querySelector<HTMLElement>(".viewer")!;
  expect(viewer.dataset.flight).toBeUndefined();
  expect(viewer.dataset.hide).toBe("false");
  expect(flier()).toBeNull();
});

it("一打开就出错：不留飞行元素，格子不一直藏着；关掉再打开照常起飞", async () => {
  broken.now = true;
  render(<Harness />);
  fireEvent.click(screen.getByText("打开"));
  await act(async () => {});
  expect(screen.getByRole("alert", { name: "无法显示图片" })).toBeTruthy();
  expect(flier()).toBeNull();
  expect(hiddenTile()).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  broken.now = false;
  fireEvent.click(screen.getByText("打开"));
  await waitFor(() => expect(flier()).not.toBeNull());
});
