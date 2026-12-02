import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resize } from "../../test/platform";
import { dockProps, libraries, library, nav, renderDock, setUpDock } from "./compass.fixtures";

vi.mock("../../library/SaveDestination", async () =>
  (await import("./compassLibraries.fixtures")).saveDestinationMock(),
);

beforeEach(setUpDock);
afterEach(() => vi.restoreAllMocks());

describe("巡航：五个去处与搜索", () => {
  it("当前去处标 aria-current=page，各项不带按下状态；点别的去处交给页面", () => {
    const { props, root } = renderDock({ place: "recommended" });
    expect(root().dataset.mode).toBe("cruise");
    const buttons = within(nav()).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "新作",
      "推荐",
      "榜单",
      "我的收藏",
      "画师",
      "搜索，Ctrl+F",
    ]);
    expect(buttons.filter((b) => b.getAttribute("aria-current") === "page")).toEqual([buttons[1]]);
    expect(buttons.some((b) => b.hasAttribute("aria-pressed"))).toBe(false);
    fireEvent.click(buttons[2]);
    expect(props.onPlace).toHaveBeenCalledWith("ranking");
    fireEvent.click(buttons[5]);
    expect(props.search.onOpen).toHaveBeenCalled();
  });

  it("新作、推荐没有伴生胶囊；读数写当前去处", () => {
    renderDock();
    expect(screen.queryByRole("group", { name: "去处选项" })).toBeNull();
    expect(nav().querySelector(".k-dock-readout")?.textContent).toBe("新作");
  });

  it("Ctrl+F 打开搜索；多选时不响应", () => {
    const { props, rerender } = renderDock();
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(props.search.onOpen).toHaveBeenCalledTimes(1);
    rerender({
      selection: { kind: "works", count: 1, onFavorite() {}, onCollect() {}, onCollectElsewhere() {}, onClear() {} },
    });
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(props.search.onOpen).toHaveBeenCalledTimes(1);
  });

  it("不加 Alt+数字切去处", () => {
    const { props } = renderDock();
    fireEvent.keyDown(window, { key: "3", altKey: true });
    expect(props.onPlace).not.toHaveBeenCalled();
  });

  it("巡航排与账号浮岛水平相碰时按实测位置上抬，离开时放下", () => {
    let barWidth = 740;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("pw-dock-bar") ? barWidth : 0;
    });
    const { root } = renderDock();
    const main = document.querySelector<HTMLElement>(".host");
    if (!main) throw new Error("没有主区");
    const account = document.createElement("div");
    account.className = "pw-account";
    Object.defineProperty(account, "offsetHeight", { configurable: true, value: 40 });
    main.prepend(account);
    const rect = (left: number, right: number) =>
      ({
        x: left,
        y: 0,
        top: 0,
        left,
        right,
        bottom: 800,
        width: right - left,
        height: 800,
        toJSON: () => ({}),
      }) as DOMRect;
    main.getBoundingClientRect = () => rect(0, 900);
    account.getBoundingClientRect = () => rect(820, 860);

    act(() => resize(main));
    expect(root().dataset.lift).toBe("true");
    expect(root().style.getPropertyValue("--pw-dock-lift")).toBe("52px");

    barWidth = 300;
    act(() => resize(main));
    expect(root().dataset.lift).toBeUndefined();
    expect(root().style.getPropertyValue("--pw-dock-lift")).toBe("");
  });
});

describe("伴生胶囊", () => {
  it("榜单：日榜、周榜、月榜与自动收图，读数是榜单周期", () => {
    const { props } = renderDock({ place: "ranking" });
    const pill = screen.getByRole("group", { name: "去处选项" });
    fireEvent.click(within(pill).getByRole("button", { name: "周榜" }));
    expect(props.ranking.onPeriod).toHaveBeenCalledWith("week");
    expect(within(pill).getByRole("button", { name: "自动收日榜，已关闭" }).textContent).toContain("自动收图");
    expect(nav().querySelector(".k-dock-readout")?.textContent).toBe("榜单");
  });

  it("自动收图向上弹菜单：开关，开着时选图库或新建", async () => {
    const { props, rerender } = renderDock({ place: "ranking" });
    fireEvent.click(screen.getByRole("button", { name: "自动收日榜，已关闭" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitemradio")).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "自动收日榜" }));
    expect(props.ranking.onToggle).toHaveBeenCalledWith(true);

    rerender({
      place: "ranking",
      ranking: { ...props.ranking, auto: { subscriptionId: "sub-1", libraryId: "lib-a" } },
    });
    const on = await screen.findByRole("button", { name: "自动收日榜，收进「参考」" });
    expect(on.dataset.state).toBe("on");
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: "参考" }).getAttribute("aria-checked")).toBe("true"),
    );
    fireEvent.click(screen.getByRole("menuitemradio", { name: "照片" }));
    expect(props.ranking.onPickLibrary).toHaveBeenCalledWith("sub-1", "lib-b");
  });

  it("新建图库交给页面", async () => {
    const { props } = renderDock({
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
    renderDock({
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
    const { rerender } = renderDock({ place: "bookmarks", bookmarks: removed });
    const trigger = screen.getByRole("button", { name: "同步收藏到图库，图库已移除" });
    expect(trigger.textContent).toContain("图库已移除");
    expect(trigger.querySelector(".k-warn-icon")).not.toBeNull();

    libraries.ready = false;
    libraries.list = [];
    rerender({ place: "bookmarks", bookmarks: { ...removed, auto: { subscriptionId: "s", libraryId: "lib-a" } } });
    const loading = screen.getByRole("button", { name: "同步收藏到图库" });
    expect(loading.dataset.state).toBe("on");
    expect(loading.querySelector(".k-warn-icon")).toBeNull();
    expect(loading.textContent).toBe("自动收图");
  });

  it("我的收藏：公开或非公开、仅看未收，读数跟着公开范围", () => {
    const { props, rerender } = renderDock({ place: "bookmarks" });
    const pill = screen.getByRole("group", { name: "去处选项" });
    fireEvent.click(within(pill).getByRole("button", { name: "非公开" }));
    expect(props.bookmarks.onVisibility).toHaveBeenCalledWith("private");
    const only = within(pill).getByRole("button", { name: "仅看未收" });
    expect(only.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(only);
    expect(props.bookmarks.onOnlyUncollected).toHaveBeenCalledWith(true);
    rerender({ place: "bookmarks", bookmarks: { ...props.bookmarks, visibility: "private" } });
    expect(nav().querySelector(".k-dock-readout")?.textContent).toBe("我的收藏");
  });

  it("画师名录：速切画师与订阅了几位", () => {
    renderDock({ place: "artists" });
    const pill = screen.getByRole("group", { name: "去处选项" });
    expect(within(pill).getByRole("button", { name: "速切画师" }).getAttribute("aria-expanded")).toBe("false");
    expect(pill.textContent).toContain("3 位画师");
  });

  it("看一位画师：画师名、插画或漫画、名录", () => {
    const { props } = renderDock({
      place: "artists",
      artists: { ...dockProps().artists, current: { userId: "11", name: "Alice" } },
    });
    const pill = screen.getByRole("group", { name: "去处选项" });
    expect(within(pill).getByRole("button", { name: "Alice" }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(within(pill).getByRole("button", { name: "漫画" }));
    expect(props.artists.onKind).toHaveBeenCalledWith("manga");
    fireEvent.click(within(pill).getByRole("button", { name: "完整名录" }));
    expect(props.artists.onOpenDirectory).toHaveBeenCalled();
    expect(nav().querySelector(".k-dock-readout")?.textContent).toBe("画师");
  });
});
