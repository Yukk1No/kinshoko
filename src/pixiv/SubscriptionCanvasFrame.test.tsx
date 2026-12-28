import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resize } from "../test/platform";
import { HeldViews, useViewReady } from "./HeldViews";
import { fitFor, SubscriptionCanvasFrame } from "./SubscriptionCanvasFrame";

const inspector = { open: false, toggle: vi.fn() };
vi.mock("./PixivInspector", async (original) => ({
  ...(await original<typeof import("./PixivInspector")>()),
  usePixivInspectorContext: () => inspector,
}));

afterEach(() => {
  inspector.open = false;
  vi.useRealTimers();
});

function Wall({ name, ready }: { name: string; ready: boolean }) {
  useViewReady(ready);
  return <div className="pw-wall" data-testid={name} />;
}

function places(current: string, ready = true) {
  return (
    <SubscriptionCanvasFrame viewerOpen={false} viewKey={current} top={() => null}>
      <HeldViews
        current={current}
        resetKey={false}
        views={[
          { key: "A", keep: true, node: <Wall name="A" ready /> },
          { key: "B", keep: true, node: <Wall name="B" ready={ready} /> },
        ]}
      />
    </SubscriptionCanvasFrame>
  );
}

function frame({ viewerOpen = false, viewKey = "following" } = {}) {
  return (
    <SubscriptionCanvasFrame
      viewerOpen={viewerOpen}
      viewKey={viewKey}
      top={() => (
        <div className="pw-top-island" role="group" aria-label="去处选项">
          <button type="button">周榜</button>
        </div>
      )}
    >
      <div className="pw-view">
        <div className="pw-wall" data-testid="wall" />
      </div>
    </SubscriptionCanvasFrame>
  );
}

const page = () => document.querySelector<HTMLElement>(".pw-page")!;

describe("订阅页画布外框", () => {
  it("从滚过的 A 切到顶端的 B，等待、淡出和退场后都没有雾带，回 A 时恢复", () => {
    vi.useFakeTimers();
    const { rerender } = render(places("A", false));
    const a = screen.getByTestId("A");
    a.scrollTop = 50;
    fireEvent.scroll(a);
    expect(page().hasAttribute("data-scrolled")).toBe(true);
    rerender(places("B", false));
    expect(a.closest('[data-held="held"]')).toBeTruthy();
    expect(page().hasAttribute("data-scrolled")).toBe(false);
    rerender(places("B"));
    expect(a.closest('[data-held="fading"]')).toBeTruthy();
    fireEvent.scroll(a);
    expect(page().hasAttribute("data-scrolled")).toBe(false);
    act(() => vi.runOnlyPendingTimers());
    expect(page().hasAttribute("data-scrolled")).toBe(false);
    rerender(places("A"));
    expect(page().hasAttribute("data-scrolled")).toBe(true);
  });

  it("B 原来滚过，切回时立刻显示雾带；淡出中 B 回到顶部，退场后不用再滚一次", () => {
    vi.useFakeTimers();
    const { rerender } = render(places("B"));
    const b = screen.getByTestId("B");
    b.scrollTop = 25;
    fireEvent.scroll(b);
    rerender(places("A"));
    act(() => vi.runOnlyPendingTimers());
    expect(page().hasAttribute("data-scrolled")).toBe(false);
    rerender(places("B"));
    expect(page().hasAttribute("data-scrolled")).toBe(true);
    b.scrollTop = 0;
    act(() => vi.runOnlyPendingTimers());
    expect(page().hasAttribute("data-scrolled")).toBe(false);
  });

  it("停在顶上时没有 data-scrolled；内容滚进顶行（超过 4 px）才有，滚回去又没有", () => {
    render(frame());
    const wall = screen.getByTestId("wall");
    expect(page().hasAttribute("data-scrolled")).toBe(false);
    wall.scrollTop = 4;
    fireEvent.scroll(wall);
    expect(page().hasAttribute("data-scrolled")).toBe(false);
    wall.scrollTop = 30;
    fireEvent.scroll(wall);
    expect(page().hasAttribute("data-scrolled")).toBe(true);
    wall.scrollTop = 0;
    fireEvent.scroll(wall);
    expect(page().hasAttribute("data-scrolled")).toBe(false);
  });

  it("拖窗带与雾带都在；左上的岛与角岛平时能用", () => {
    render(frame());
    expect(page().querySelector(".pw-dragband")?.hasAttribute("data-tauri-drag-region")).toBe(true);
    expect(page().querySelector(".pw-topscrim")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("button", { name: "周榜" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "详情" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
  });

  it("查看器开着时两座岛都让开：不能点、读屏不读，窗口控件交给查看器", () => {
    render(frame({ viewerOpen: true }));
    const left = page().querySelector<HTMLElement>(".pw-top-left")!;
    const corner = page().querySelector<HTMLElement>(".pw-corner-island")!;
    for (const island of [left, corner]) {
      expect(island.dataset.away).toBe("true");
      expect(island.hasAttribute("inert")).toBe(true);
      expect(island.getAttribute("aria-hidden")).toBe("true");
    }
    expect(screen.queryByRole("button", { name: "关闭" })).toBeNull();
  });

  it("给角岛、右边距和额外 64 px 拖窗区留位；角岛改宽、卸下都重算", () => {
    const { rerender } = render(frame());
    const corner = page().querySelector<HTMLElement>(".pw-corner-island")!;
    const left = page().querySelector<HTMLElement>(".pw-top-left")!;
    let width = 152;
    Object.defineProperty(page(), "clientWidth", { value: 640 });
    Object.defineProperty(corner, "offsetWidth", { get: () => width });
    act(() => resize(page()));
    expect(left.style.getPropertyValue("--pw-corner-w")).toBe("224px");
    width += 20;
    act(() => resize(corner));
    expect(left.style.getPropertyValue("--pw-corner-w")).toBe("244px");
    inspector.open = true;
    rerender(frame());
    expect(left.style.getPropertyValue("--pw-corner-w")).toBe("64px");
    expect(left.querySelector("button")?.closest("[data-tauri-drag-region]")).toBeNull();
  });

  it("详情面板开着时角岛卸下，开关与窗口控件都在面板里", () => {
    inspector.open = true;
    render(frame());
    expect(page().querySelector(".pw-corner-island")).toBeNull();
    expect(page().style.getPropertyValue("--pw-corner-w")).toBe("");
  });
});

describe("左上岛的宽度档位（订阅页补充件 §4.4）", () => {
  it("按扣除角岛、间距和拖窗区后的实际可用宽度分档", () => {
    expect(fitFor(null)).toBe("wide");
    expect(fitFor(216)).toBe("wide");
    expect(fitFor(215)).toBe("compact");
    expect(fitFor(176)).toBe("compact");
    expect(fitFor(175)).toBe("narrow");
    expect(fitFor(0)).toBe("narrow");
  });
});
