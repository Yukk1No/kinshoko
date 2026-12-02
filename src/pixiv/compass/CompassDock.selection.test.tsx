import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resize } from "../../test/platform";
import { CompassDock } from "./CompassDock";
import { dockProps, hostBox, nav, renderDock, setUpDock } from "./compass.fixtures";

vi.mock("../../library/SaveDestination", async () =>
  (await import("./compassLibraries.fixtures")).saveDestinationMock(),
);

beforeEach(setUpDock);
afterEach(() => vi.restoreAllMocks());

describe("多选接管", () => {
  it("作品：收藏、收进图库、收到别处…、退出选择", () => {
    const works = {
      kind: "works" as const,
      count: 3,
      onFavorite: vi.fn(),
      onCollect: vi.fn(),
      onCollectElsewhere: vi.fn(),
      onClear: vi.fn(),
    };
    const { root } = renderDock({ selection: works, place: "ranking" });
    expect(root().dataset.mode).toBe("selection");
    expect(screen.queryByRole("group", { name: "去处选项" })).toBeNull();
    const dock = screen.getByRole("toolbar", { name: "已选 3 件" });
    expect(dock.querySelector(".k-dock-readout")?.textContent).toBe("已选 3 件");
    for (const [name, fn] of [
      ["收藏", works.onFavorite],
      ["收进图库", works.onCollect],
      ["收到别处…", works.onCollectElsewhere],
      ["退出选择", works.onClear],
    ] as const) {
      fireEvent.click(within(dock).getByRole("button", { name }));
      expect(fn).toHaveBeenCalledTimes(1);
    }
  });

  it("托盘里的页：都已收时是再收一次", () => {
    const pages = {
      kind: "pages" as const,
      count: 2,
      allCollected: true,
      onCollect: vi.fn(),
      onCollectElsewhere: vi.fn(),
      onClear: vi.fn(),
    };
    renderDock({ selection: pages });
    const dock = screen.getByRole("toolbar", { name: "已选 2 页" });
    fireEvent.click(within(dock).getByRole("button", { name: "再收一次" }));
    expect(pages.onCollect).toHaveBeenCalled();
    fireEvent.click(within(dock).getByRole("button", { name: "收到别处…" }));
    expect(pages.onCollectElsewhere).toHaveBeenCalled();
  });

  it("画师名录：改收进的库、取消订阅；忙时只有退出选择能点", async () => {
    const artists = {
      kind: "artists" as const,
      count: 2,
      libraryId: "lib-a",
      onPickLibrary: vi.fn(),
      onCreateLibrary: vi.fn(),
      onUnsubscribe: vi.fn(),
      onClear: vi.fn(),
    };
    const { rerender } = renderDock({ selection: artists, place: "artists" });
    const dock = screen.getByRole("toolbar", { name: "已选 2 位" });
    fireEvent.click(within(dock).getByRole("button", { name: "取消订阅" }));
    expect(artists.onUnsubscribe).toHaveBeenCalled();
    fireEvent.click(within(dock).getByRole("button", { name: "改收进的库" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "照片" }));
    expect(artists.onPickLibrary).toHaveBeenCalledWith("lib-b");

    rerender({ selection: { ...artists, busy: true }, place: "artists" });
    const busy = screen.getByRole("toolbar", { name: "已选 2 位" });
    expect((within(busy).getByRole("button", { name: "取消订阅" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(busy).getByRole("button", { name: "改收进的库" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(busy).getByRole("button", { name: "退出选择" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("窄主区收成紧凑样子", () => {
  it("主区窄于 400 px：去掉巡航读数、短文字，搜索不放提交按钮", () => {
    hostBox.width = 399;
    const { root, rerender, props } = renderDock({ place: "ranking" });
    expect(root().dataset.compact).toBe("true");
    expect(nav().querySelector(".k-dock-readout")).toBeNull();
    expect(within(nav()).getByRole("button", { name: "搜索" })).toBeTruthy();
    const pill = screen.getByRole("group", { name: "去处选项" });
    expect(within(pill).getByRole("button", { name: "周榜" }).textContent).toBe("周");
    expect(within(pill).getByRole("button", { name: "自动收日榜，已关闭" }).textContent).toBe("自动");

    rerender({ place: "bookmarks" });
    expect(screen.getByRole("button", { name: "仅看未收" }).textContent).toBe("未收");

    rerender({ search: { ...props.search, open: true, text: "x" } });
    expect(screen.queryByRole("button", { name: /^搜索$/ })).toBeNull();
  });

  it("多选的读数在紧凑时改短，不去掉", () => {
    hostBox.width = 264;
    renderDock({
      selection: { kind: "works", count: 4, onFavorite() {}, onCollect() {}, onCollectElsewhere() {}, onClear() {} },
    });
    expect(screen.getByRole("toolbar", { name: "已选 4 件" }).querySelector(".k-dock-readout")?.textContent).toBe(
      "4 件",
    );
  });

  it("主区变宽变窄时跟着换", () => {
    const { root } = renderDock();
    expect(root().dataset.compact).toBeUndefined();
    hostBox.width = 300;
    act(() => resize(root().parentElement!));
    expect(root().dataset.compact).toBe("true");
    hostBox.width = 400;
    act(() => resize(root().parentElement!));
    expect(root().dataset.compact).toBeUndefined();
  });

  it("托盘的最大高度按 Dock 上方剩下的高度定；再矮也留一行，没量到时用样式表默认值", () => {
    let pillTop = 300;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const box = (top: number, height: number) => ({ top, bottom: top + height, height }) as DOMRect;
      if (this.classList.contains("host")) return box(0, 400);
      if (this.classList.contains("pw-dock-pill")) return box(pillTop, 36);
      return box(0, 0);
    });
    const { root } = renderDock({ place: "artists" });
    expect(root().style.getPropertyValue("--pw-dock-room")).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "速切画师" }));
    expect(root().style.getPropertyValue("--pw-dock-room")).toBe("280px");
    pillTop = 60;
    act(() => resize(root().parentElement!));
    expect(root().style.getPropertyValue("--pw-dock-room")).toBe("40px");
  });

  it("根元素交给页面量高度", () => {
    let measured: HTMLDivElement | null = null;
    render(
      <div className="host">
        <CompassDock
          {...dockProps()}
          ref={(el) => {
            measured = el;
          }}
        />
      </div>,
    );
    expect(measured).toBe(document.querySelector(".pw-dock"));
  });
});
