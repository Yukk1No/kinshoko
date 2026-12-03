import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fitFor, SubscriptionCanvasFrame } from "./SubscriptionCanvasFrame";

const inspector = { open: false, toggle: vi.fn() };
vi.mock("./PixivInspector", () => ({ usePixivInspectorContext: () => inspector }));

afterEach(() => {
  inspector.open = false;
});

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

  it("详情面板开着时角岛卸下，开关与窗口控件都在面板里", () => {
    inspector.open = true;
    render(frame());
    expect(page().querySelector(".pw-corner-island")).toBeNull();
    expect(page().style.getPropertyValue("--pw-corner-w")).toBe("");
  });
});

describe("左上岛的宽度档位（订阅页补充件 §4.4）", () => {
  it("400 起宽档，360–399 紧凑，窄于 360 收成一颗；还没量出来时按宽档", () => {
    expect(fitFor(0)).toBe("wide");
    expect(fitFor(400)).toBe("wide");
    expect(fitFor(399)).toBe("compact");
    expect(fitFor(360)).toBe("compact");
    expect(fitFor(359)).toBe("narrow");
    expect(fitFor(256)).toBe("narrow");
  });
});
