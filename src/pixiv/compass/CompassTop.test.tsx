import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dockProps, libraries, library, setUpDock } from "./compass.fixtures";
import { CompassTop } from "./CompassTop";

vi.mock("../../library/SaveDestination", async () =>
  (await import("./compassLibraries.fixtures")).saveDestinationMock(),
);

beforeEach(setUpDock);
afterEach(() => vi.restoreAllMocks());

type Props = Parameters<typeof CompassTop>[0];

/** 左上的岛；入参从罗盘 Dock 的测试入参里取，`over` 按块覆盖。 */
function renderTop(over: Partial<Props> = {}) {
  const { place, ranking, bookmarks, artists } = dockProps();
  const props: Props = { place, ranking, bookmarks, artists, compact: false, ...over };
  const view = render(<CompassTop {...props} />);
  const rerender = (next: Partial<Props>) => view.rerender(<CompassTop {...props} {...next} />);
  return { props, rerender };
}

const island = () => screen.getByRole("group", { name: "去处选项" });

describe("左上的岛：去处的选项", () => {
  it("新作、推荐与画师名录没有岛", () => {
    const { rerender } = renderTop({ place: "following" });
    expect(screen.queryByRole("group", { name: "去处选项" })).toBeNull();
    rerender({ place: "recommended" });
    expect(screen.queryByRole("group", { name: "去处选项" })).toBeNull();
    rerender({ place: "artists" });
    expect(screen.queryByRole("group", { name: "去处选项" })).toBeNull();
  });

  it("岛是同心玻璃岛：一层 .pw-top-island，分段不再套凹槽", () => {
    renderTop({ place: "ranking" });
    expect(island().classList.contains("pw-top-island")).toBe(true);
    expect(island().querySelector(":scope > .k-seg")).not.toBeNull();
  });

  it("榜单：日榜、周榜、月榜与自动收图", () => {
    const { props } = renderTop({ place: "ranking" });
    fireEvent.click(within(island()).getByRole("button", { name: "周榜" }));
    expect(props.ranking.onPeriod).toHaveBeenCalledWith("week");
    expect(within(island()).getByRole("button", { name: "自动收日榜，已关闭" }).textContent).toContain("自动收图");
  });

  it("自动收图向下弹菜单：开关，开着时选图库或新建", async () => {
    const { props, rerender } = renderTop({ place: "ranking" });
    fireEvent.click(screen.getByRole("button", { name: "自动收日榜，已关闭" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitemradio")).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "自动收日榜" }));
    expect(props.ranking.onToggle).toHaveBeenCalledWith(true);

    rerender({ ranking: { ...props.ranking, auto: { subscriptionId: "sub-1", libraryId: "lib-a" } } });
    const on = await screen.findByRole("button", { name: "自动收日榜，收进「参考」" });
    expect(on.dataset.state).toBe("on");
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: "参考" }).getAttribute("aria-checked")).toBe("true"),
    );
    fireEvent.click(screen.getByRole("menuitemradio", { name: "照片" }));
    expect(props.ranking.onPickLibrary).toHaveBeenCalledWith("sub-1", "lib-b");
  });

  it("新建图库交给页面", async () => {
    const { props } = renderTop({
      place: "ranking",
      ranking: { ...dockProps().ranking, auto: { subscriptionId: "sub-1", libraryId: "lib-a" } },
    });
    fireEvent.click(screen.getByRole("button", { name: "自动收日榜，收进「参考」" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建图库…" }));
    expect(props.ranking.onCreateLibrary).toHaveBeenCalledWith("sub-1");
  });

  it("收进的图库未连接时带警示，菜单里列出但不能选；同名图库带路径", async () => {
    libraries.list = [
      library("lib-a", "参考", "D:/work/one/refs/参考"),
      library("lib-c", "参考", "D:/work/two/refs/参考"),
      library("lib-x", "旧盘", "F:/old", true),
    ];
    renderTop({
      place: "bookmarks",
      bookmarks: { ...dockProps().bookmarks, auto: { subscriptionId: "s", libraryId: "lib-x" } },
    });
    const trigger = screen.getByRole("button", { name: "同步收藏到图库，图库未连接" });
    expect(trigger.dataset.state).toBe("offline");
    expect(trigger.querySelector(".k-warn-icon")).not.toBeNull();
    fireEvent.click(trigger);
    const gone = await screen.findByRole("menuitemradio", { name: "旧盘（未连接）" });
    expect(gone.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("menuitemradio", { name: "参考（…/one/refs/参考）" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "参考（…/two/refs/参考）" })).toBeTruthy();
  });

  it("收进的图库已移除时写“图库已移除”；图库名单还在读时不示警", () => {
    const removed = { ...dockProps().bookmarks, auto: { subscriptionId: "s", libraryId: "lib-zzz" } };
    const { rerender } = renderTop({ place: "bookmarks", bookmarks: removed });
    const trigger = screen.getByRole("button", { name: "同步收藏到图库，图库已移除" });
    expect(trigger.textContent).toContain("图库已移除");
    expect(trigger.querySelector(".k-warn-icon")).not.toBeNull();

    libraries.ready = false;
    libraries.list = [];
    rerender({ bookmarks: { ...removed, auto: { subscriptionId: "s", libraryId: "lib-a" } } });
    const loading = screen.getByRole("button", { name: "同步收藏到图库" });
    expect(loading.dataset.state).toBe("on");
    expect(loading.querySelector(".k-warn-icon")).toBeNull();
    expect(loading.textContent).toBe("自动收图");
  });

  it("我的收藏：公开或非公开、仅看未收", () => {
    const { props } = renderTop({ place: "bookmarks" });
    fireEvent.click(within(island()).getByRole("button", { name: "非公开" }));
    expect(props.bookmarks.onVisibility).toHaveBeenCalledWith("private");
    const only = within(island()).getByRole("button", { name: "仅看未收" });
    expect(only.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(only);
    expect(props.bookmarks.onOnlyUncollected).toHaveBeenCalledWith(true);
  });

  it("看一位画师：← 名录、画师名、插画或漫画", () => {
    const { props } = renderTop({
      place: "artists",
      artists: { ...dockProps().artists, current: { userId: "11", name: "Alice" } },
    });
    expect(island().textContent).toContain("Alice");
    fireEvent.click(within(island()).getByRole("button", { name: "漫画" }));
    expect(props.artists.onKind).toHaveBeenCalledWith("manga");
    fireEvent.click(within(island()).getByRole("button", { name: "完整名录" }));
    expect(props.artists.onOpenDirectory).toHaveBeenCalled();
  });

  it("主区窄于 400 px：短文字", () => {
    const { rerender } = renderTop({ place: "ranking", compact: true });
    expect(within(island()).getByRole("button", { name: "周榜" }).textContent).toBe("周");
    expect(within(island()).getByRole("button", { name: "自动收日榜，已关闭" }).textContent).toBe("自动");
    rerender({ place: "bookmarks" });
    expect(screen.getByRole("button", { name: "仅看未收" }).textContent).toBe("未收");
  });
});
