import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceDirectory } from "../../bindings/WorkspaceDirectory";
import { resize } from "../../test/platform";
import { CompassDock } from "./CompassDock";
import { dockProps, library } from "./compass.fixtures";

const libraries = vi.hoisted(() => ({ list: [] as WorkspaceDirectory[] }));
vi.mock("../../library/SaveDestination", () => ({ useSaveDestination: () => ({ providers: libraries.list }) }));

let width = 900;
beforeEach(() => {
  mockConvertFileSrc("windows");
  width = 900;
  libraries.list = [library("lib-a", "参考", "D:/refs"), library("lib-b", "照片", "D:/photos")];
  const base = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!.get!;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("host") ? width : base.call(this);
  });
});
afterEach(() => vi.restoreAllMocks());

function renderDock(over: Parameters<typeof dockProps>[0] = {}) {
  const props = dockProps(over);
  const view = render(
    <div className="host">
      <CompassDock {...props} />
    </div>,
  );
  const rerender = (next: Parameters<typeof dockProps>[0]) =>
    view.rerender(
      <div className="host">
        <CompassDock {...props} {...next} />
      </div>,
    );
  return { props, rerender, root: () => document.querySelector<HTMLElement>(".pw-dock")! };
}

const nav = () => screen.getByRole("toolbar", { name: "订阅去处" });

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
});

describe("伴生胶囊", () => {
  it("榜单：日榜、周榜、月榜与自动收图，读数是榜单周期", () => {
    const { props } = renderDock({ place: "ranking" });
    const pill = screen.getByRole("group", { name: "去处选项" });
    fireEvent.click(within(pill).getByRole("button", { name: "周榜" }));
    expect(props.ranking.onPeriod).toHaveBeenCalledWith("week");
    expect(within(pill).getByRole("button", { name: "自动收日榜，已关闭" }).textContent).toContain("自动收图");
    expect(nav().querySelector(".k-dock-readout")?.textContent).toBe("日榜");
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

  it("收进的图库不可用时带警示，菜单里列出但不能选；同名图库带路径", async () => {
    libraries.list = [
      library("lib-a", "参考", "D:/work/one/refs/参考"),
      library("lib-c", "参考", "D:/work/two/refs/参考"),
      library("lib-x", "旧盘", "F:/old", true),
    ];
    renderDock({
      place: "bookmarks",
      bookmarks: { ...dockProps().bookmarks, auto: { subscriptionId: "s", libraryId: "lib-x" } },
    });
    const trigger = screen.getByRole("button", { name: "同步收藏到图库，图库不可用" });
    expect(trigger.dataset.state).toBe("offline");
    expect(trigger.querySelector(".k-warn-icon")).not.toBeNull();
    fireEvent.click(trigger);
    const gone = await screen.findByRole("menuitemradio", { name: "旧盘（不可用）" });
    expect(gone.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("menuitemradio", { name: "参考（…/one/refs/参考）" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "参考（…/two/refs/参考）" })).toBeTruthy();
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
    expect(nav().querySelector(".k-dock-readout")?.textContent).toBe("非公开收藏");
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

describe("速切托盘的开合", () => {
  const tray = () => screen.queryByRole("region", { name: "速切画师" });
  const gone = () => waitFor(() => expect(tray()).toBeNull());

  it("Dock 上的“画师”再点一次、或在它上面按上键，拉出托盘；再点收起", async () => {
    const { root } = renderDock({ place: "artists" });
    const artists = within(nav()).getByRole("button", { name: "画师" });
    fireEvent.click(artists);
    expect(tray()).not.toBeNull();
    expect(root().dataset.mode).toBe("artistTray");
    expect(screen.getByRole("button", { name: "速切画师" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(artists);
    expect(root().dataset.mode).toBe("cruise");
    await gone();
    fireEvent.keyDown(artists, { key: "ArrowUp" });
    expect(tray()).not.toBeNull();
  });

  it("换去处、进多选或搜索时收起，回来时不再自己弹出", async () => {
    const { props, rerender, root } = renderDock({ place: "artists" });
    fireEvent.click(screen.getByRole("button", { name: "速切画师" }));
    expect(tray()).not.toBeNull();
    rerender({ place: "artists", search: { ...props.search, open: true } });
    await gone();
    rerender({ place: "artists" });
    expect(root().dataset.mode).toBe("cruise");
    expect(tray()).toBeNull();
  });

  it("焦点在胶囊上时按 Esc 也收起，焦点回到开它的按钮", async () => {
    const { root } = renderDock({ place: "artists" });
    const toggle = screen.getByRole("button", { name: "速切画师" });
    toggle.focus();
    fireEvent.click(toggle);
    toggle.focus();
    fireEvent.keyDown(toggle, { key: "Escape", isComposing: true });
    expect(root().dataset.mode).toBe("artistTray");
    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(root().dataset.mode).toBe("cruise");
    await gone();
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  it("点到 Dock 外面收起，焦点留在点到的地方", async () => {
    const { root } = renderDock({ place: "artists" });
    fireEvent.click(screen.getByRole("button", { name: "速切画师" }));
    fireEvent.pointerDown(document.body);
    expect(root().dataset.mode).toBe("cruise");
    await gone();
  });
});

describe("搜索", () => {
  it("凹槽搜索条换掉 Dock；关键词回车提交，链接写“打开”", () => {
    const { props, root, rerender } = renderDock({ search: { ...dockProps().search, open: true, text: "miku" } });
    expect(root().dataset.mode).toBe("search");
    expect(screen.queryByRole("toolbar", { name: "订阅去处" })).toBeNull();
    const input = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.search.onSubmit).toHaveBeenCalledWith({ kind: "works", word: "miku" });

    rerender({ search: { ...props.search, open: true, text: "https://www.pixiv.net/users/678" } });
    const open = screen.getByRole("button", { name: "打开画师 678" });
    expect(open.textContent).toBe("打开");
    fireEvent.click(open);
    expect(props.search.onSubmit).toHaveBeenLastCalledWith({ kind: "artist", id: "678" });
  });

  it("Esc 收起；输入法选字时的 Esc 不收起", () => {
    const { props } = renderDock({ search: { ...dockProps().search, open: true, text: "mi" } });
    const input = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
    expect(props.search.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(props.search.onClose).toHaveBeenCalledTimes(1);
  });

  it("切换作品或画师", () => {
    const { props } = renderDock({ search: { ...dockProps().search, open: true } });
    fireEvent.click(screen.getByRole("button", { name: "画师" }));
    expect(props.search.onKind).toHaveBeenCalledWith("artists");
  });
});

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
    width = 399;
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
    width = 264;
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
    width = 300;
    act(() => resize(root().parentElement!));
    expect(root().dataset.compact).toBe("true");
    width = 400;
    act(() => resize(root().parentElement!));
    expect(root().dataset.compact).toBeUndefined();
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
