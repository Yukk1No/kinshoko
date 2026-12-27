import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resize } from "../../test/platform";
import { fakeBackend } from "../../test/backend";
import { TaggingFeedbackProvider } from "../../tagging/TaggingFeedbackProvider";
import { CompassDock } from "./CompassDock";
import { dockProps, hostBox, nav, renderDock, setUpDock } from "./compass.fixtures";
import type { CompassAccount } from "./types";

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

  it("没有读数，也不在 Dock 上方带胶囊", () => {
    const { root } = renderDock({ place: "ranking" });
    expect(nav().querySelector(".k-dock-readout")).toBeNull();
    expect(root().querySelector(".pw-top-island")).toBeNull();
    expect(screen.queryByRole("group", { name: "去处选项" })).toBeNull();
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

  it("搜索已展开时 Ctrl+F 重新聚焦原输入框，保留搜索词", () => {
    const { props, rerender } = renderDock();
    rerender({ search: { ...props.search, open: true, text: "海岸" } });
    const input = screen.getByRole<HTMLInputElement>("searchbox");
    expect(document.activeElement).toBe(input);
    input.blur();
    expect(document.activeElement).not.toBe(input);
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("海岸");
    expect(props.search.onOpen).not.toHaveBeenCalled();
  });

  it("Esc 收起搜索后焦点回到搜索按钮", async () => {
    const { props, rerender } = renderDock();
    rerender({ search: { ...props.search, open: true } });
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
    expect(props.search.onClose).toHaveBeenCalledTimes(1);
    rerender({ search: props.search });
    const button = within(nav()).getByRole("button", { name: "搜索，Ctrl+F" });
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("不加 Alt+数字切去处", () => {
    const { props } = renderDock();
    fireEvent.keyDown(window, { key: "3", altKey: true });
    expect(props.onPlace).not.toHaveBeenCalled();
  });
});

describe("再点当前去处", () => {
  it("榜单：再点弹出日榜、周榜、月榜；选了就收起，焦点回到榜单", async () => {
    const { props } = renderDock({ place: "ranking" });
    const ranking = within(nav()).getByRole("button", { name: "榜单" });
    expect(ranking.getAttribute("aria-haspopup")).toBe("menu");
    expect(ranking.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(ranking);
    const menu = await screen.findByRole("menu", { name: "榜单" });
    expect(ranking.getAttribute("aria-expanded")).toBe("true");
    expect(ranking.classList.contains("is-open")).toBe(true);
    expect(within(menu).getByRole("menuitemradio", { name: "日榜" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "周榜" }));
    expect(props.ranking.onPeriod).toHaveBeenCalledWith("week");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(ranking));
    expect(props.onPlace).not.toHaveBeenCalled();
  });

  it("我的收藏：再点或按上键弹出公开范围与仅看未收", async () => {
    const { props } = renderDock({ place: "bookmarks" });
    const bookmarks = within(nav()).getByRole("button", { name: "我的收藏" });
    fireEvent.keyDown(bookmarks, { key: "ArrowUp" });
    const menu = await screen.findByRole("menu", { name: "我的收藏" });
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "仅看未收" }));
    expect(props.bookmarks.onOnlyUncollected).toHaveBeenCalledWith(true);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(bookmarks);
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitemradio", { name: "非公开" }));
    expect(props.bookmarks.onVisibility).toHaveBeenCalledWith("private");
  });

  it("不是当前去处时只是换过去；新作、推荐再点什么也不弹", () => {
    const { props } = renderDock({ place: "following" });
    expect(within(nav()).getByRole("button", { name: "榜单" }).hasAttribute("aria-haspopup")).toBe(false);
    fireEvent.click(within(nav()).getByRole("button", { name: "榜单" }));
    expect(props.onPlace).toHaveBeenCalledWith("ranking");
    fireEvent.click(within(nav()).getByRole("button", { name: "新作" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("看着搜索结果时点当前去处是回到它，不弹菜单或托盘", () => {
    for (const place of ["following", "ranking", "artists"] as const) {
      const { props, unmount } = renderDock({ place, results: true });
      const label = { following: "新作", ranking: "榜单", artists: "画师" }[place];
      const button = within(nav()).getByRole("button", { name: label });
      expect(button.hasAttribute("aria-haspopup")).toBe(false);
      fireEvent.click(button);
      expect(props.onPlace).toHaveBeenCalledWith(place);
      expect(screen.queryByRole("menu")).toBeNull();
      expect(screen.queryByRole("region", { name: "速切画师" })).toBeNull();
      unmount();
    }
  });

  it("再点弹出的菜单里也有自动收图：榜单是自动收当前周期，我的收藏是同步收藏", async () => {
    const { props } = renderDock({ place: "ranking" });
    fireEvent.click(within(nav()).getByRole("button", { name: "榜单" }));
    const menu = await screen.findByRole("menu", { name: "榜单" });
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "自动收日榜" }));
    expect(props.ranking.onToggle).toHaveBeenCalledWith(true);
    expect(screen.getByRole("menu", { name: "榜单" })).toBeTruthy();
  });

  it("自动收图开着时，再点的菜单里能换收进的图库", async () => {
    const base = dockProps().bookmarks;
    const { props } = renderDock({
      place: "bookmarks",
      bookmarks: { ...base, auto: { subscriptionId: "sub-b", libraryId: "lib-a" } },
    });
    fireEvent.click(within(nav()).getByRole("button", { name: "我的收藏" }));
    const menu = await screen.findByRole("menu", { name: "我的收藏" });
    expect(within(menu).getByRole("menuitemcheckbox", { name: "同步收藏到图库" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(menu.textContent).toContain("收进「参考」");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "改收进的库" }));
    const photos = await screen.findByRole("option", { name: "照片" });
    expect(screen.queryByRole("menu")).toBeNull();
    const cell = within(nav()).getByRole("button", { name: "我的收藏" });
    expect(cell.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(photos);
    expect(props.bookmarks.onPickLibrary).toHaveBeenCalledWith("sub-b", "lib-b");
    expect(document.activeElement).toBe(cell);
    expect(cell.getAttribute("aria-expanded")).toBe("false");
  });

  it("换了去处、进了搜索，菜单收起", async () => {
    const { props, rerender } = renderDock({ place: "ranking" });
    fireEvent.click(within(nav()).getByRole("button", { name: "榜单" }));
    await screen.findByRole("menu");
    rerender({ place: "ranking", search: { ...props.search, open: true } });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});

describe("看一位画师时的返回格（订阅页补充件 §5.1）", () => {
  const alice = () => ({ ...dockProps().artists, current: { userId: "11", name: "Alice" } });

  it("图库直达时箭头只回图库", () => {
    const artists = { ...dockProps().artists, current: { userId: "11", name: "Alice" }, onBackToLibrary: vi.fn() };
    renderDock({ place: "artists", artists });
    fireEvent.click(screen.getByRole("button", { name: "返回图库" }));
    expect(artists.onBackToLibrary).toHaveBeenCalledOnce();
    expect(artists.onOpenDirectory).not.toHaveBeenCalled();
  });
  it("Dock 最前面多一格“返回画师”，与去处之间隔一条线；点了回到名录", () => {
    const { props } = renderDock({ place: "artists", artists: alice() });
    const buttons = within(nav()).getAllByRole("button");
    expect(buttons[0].getAttribute("aria-label")).toBe("返回画师");
    expect(buttons[1].getAttribute("aria-label")).toBe("新作");
    expect(nav().querySelectorAll(".k-dock-sep")).toHaveLength(2);
    fireEvent.click(buttons[0]);
    expect(props.artists.onOpenDirectory).toHaveBeenCalledTimes(1);
    expect(props.onPlace).not.toHaveBeenCalled();
  });

  it("托盘开着时点返回格：托盘收起，焦点交给 Dock 上的“画师”", async () => {
    const { props, rerender } = renderDock({ place: "artists", artists: alice() });
    fireEvent.click(within(nav()).getByRole("button", { name: "画师" }));
    await screen.findByRole("region", { name: "速切画师" });
    fireEvent.click(within(nav()).getByRole("button", { name: "返回画师" }));
    expect(props.artists.onOpenDirectory).toHaveBeenCalledTimes(1);
    rerender({ artists: { ...alice(), current: null } });
    await waitFor(() => expect(screen.queryByRole("region", { name: "速切画师" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(within(nav()).getByRole("button", { name: "画师" })));
  });

  it("名录、别的去处、搜索结果与紧凑时没有返回格", () => {
    const cases = [
      { place: "artists" as const },
      { place: "following" as const, artists: alice() },
      { place: "artists" as const, artists: alice(), results: true },
    ];
    for (const over of cases) {
      const { unmount } = renderDock(over);
      expect(within(nav()).queryByRole("button", { name: "返回画师" })).toBeNull();
      unmount();
    }
    hostBox.width = 380;
    renderDock({ place: "artists", artists: alice() });
    expect(within(nav()).queryByRole("button", { name: "返回画师" })).toBeNull();
  });

  it("多了返回格，Dock 按 376 px 让位：860 px 主区里滑条改往上升", () => {
    hostBox.width = 860;
    const density = { value: 240, onCommit: vi.fn() };
    const { unmount } = renderDock({ place: "artists", density });
    expect(document.querySelector<HTMLElement>(".pw-density")?.dataset.tier).toBe("slider");
    unmount();
    renderDock({ place: "artists", artists: alice(), density });
    expect(document.querySelector<HTMLElement>(".pw-density")?.dataset.tier).toBe("knob");
  });
});

/** 登录着的 pixiv 账号格；面板只写出它收到了什么。 */
function account(over: Partial<CompassAccount> = {}): CompassAccount {
  return {
    name: "Mika",
    avatar: null,
    expired: false,
    panel: ({ density, close }) => (
      <div>
        <span>{density ? "面板里有图片大小" : "面板里没有图片大小"}</span>
        <button type="button" onClick={close}>
          收起面板
        </button>
      </div>
    ),
    ...over,
  };
}

describe("账号格", () => {
  it("Dock 最右一格：头像读不出时写名字的第一个字，点开面板，再点收起", async () => {
    renderDock({ account: account() });
    const cell = within(nav()).getByRole("button", { name: "pixiv 账号 Mika" });
    expect(within(nav()).getAllByRole("button").at(-1)).toBe(cell);
    expect(cell.getAttribute("aria-haspopup")).toBe("dialog");
    expect(cell.querySelector(".pw-dock-avatar.is-initial")?.textContent).toBe("M");
    expect(cell.querySelector(".pw-warn-badge")).toBeNull();
    fireEvent.click(cell);
    const panel = await screen.findByRole("dialog", { name: "pixiv 账号 Mika" });
    expect(panel.classList.contains("k-popup")).toBe(true);
    expect(cell.getAttribute("aria-expanded")).toBe("true");
    fireEvent.pointerDown(cell);
    fireEvent.click(cell);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("有头像时放头像；读不出时退回首字", () => {
    renderDock({ account: account({ avatar: "http://asset.localhost/a.png" }) });
    const cell = within(nav()).getByRole("button", { name: "pixiv 账号 Mika" });
    const img = cell.querySelector("img");
    expect(img?.getAttribute("src")).toBe("http://asset.localhost/a.png");
    fireEvent.error(img!);
    expect(cell.querySelector("img")).toBeNull();
    expect(cell.querySelector(".pw-dock-avatar")?.textContent).toBe("M");
  });

  it("登录失效：名字里说明，头像右上角挂警告角标", () => {
    renderDock({ account: account({ expired: true }) });
    const cell = within(nav()).getByRole("button", { name: "pixiv 账号 Mika，登录已失效" });
    expect(cell.querySelector(".pw-warn-badge .k-warn-icon")).not.toBeNull();
  });

  it("Esc 收起面板，焦点回到账号格", async () => {
    renderDock({ account: account() });
    const cell = within(nav()).getByRole("button", { name: "pixiv 账号 Mika" });
    fireEvent.click(cell);
    const panel = await screen.findByRole("dialog");
    fireEvent.keyDown(panel, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(cell));
  });

  it("面板里的动作可以收起面板", async () => {
    renderDock({ account: account() });
    fireEvent.click(within(nav()).getByRole("button", { name: "pixiv 账号 Mika" }));
    fireEvent.click(await screen.findByRole("button", { name: "收起面板" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("面板开着时按下别的格：面板收起，那一格照常换去处；在 Dock 空白处按下不吞掉下一次点击", async () => {
    const { props } = renderDock({ place: "following", account: account() });
    const cell = within(nav()).getByRole("button", { name: "pixiv 账号 Mika" });
    fireEvent.click(cell);
    await screen.findByRole("dialog");
    const ranking = within(nav()).getByRole("button", { name: "榜单" });
    fireEvent.pointerDown(ranking);
    fireEvent.click(ranking);
    expect(props.onPlace).toHaveBeenCalledWith("ranking");

    fireEvent.click(cell);
    await screen.findByRole("dialog");
    fireEvent.pointerDown(nav());
    fireEvent.click(within(nav()).getByRole("button", { name: "推荐" }));
    expect(props.onPlace).toHaveBeenCalledWith("recommended");
  });

  it("登录失效时悬停标签的第二行写登录已失效", () => {
    renderDock({ account: account({ expired: true }) });
    const cell = within(nav()).getByRole("button", { name: "pixiv 账号 Mika，登录已失效" });
    fireEvent.mouseEnter(cell.closest(".k-dock-cell")!);
    expect(document.querySelector(".k-dock-tip")?.textContent).toContain("登录已失效");
  });

  it("没登录时 Dock 没有账号格", () => {
    renderDock();
    expect(within(nav()).queryByRole("button", { name: /pixiv 账号/ })).toBeNull();
  });
});

describe("右下角的图片大小让位居中的 Dock", () => {
  const density = () => ({ value: 240, onCommit: vi.fn() });
  const corner = () => document.querySelector<HTMLElement>(".pw-density");

  it("宽主区滑条向左展开；变窄往上升；再窄藏起，改在账号面板里调", async () => {
    hostBox.width = 1200;
    const { root } = renderDock({ density: density(), account: account() });
    expect(corner()?.dataset.tier).toBe("slider");
    const slot = () => corner()?.querySelector<HTMLElement>(".k-density-slot") ?? null;
    // 平时都是圆钮；宽主区里滑条原地向左展开。
    expect(within(slot()!).queryByRole("slider")).toBeNull();
    fireEvent.mouseEnter(slot()!);
    expect(slot()?.hasAttribute("data-rising")).toBe(false);
    fireEvent.mouseLeave(slot()!);

    hostBox.width = 700;
    act(() => resize(root().parentElement!));
    expect(corner()?.dataset.tier).toBe("knob");
    // 左边是 Dock：滑条往上升。
    fireEvent.mouseEnter(slot()!);
    expect(slot()?.hasAttribute("data-rising")).toBe(true);
    fireEvent.mouseLeave(slot()!);
    fireEvent.click(within(nav()).getByRole("button", { name: "pixiv 账号 Mika" }));
    expect((await screen.findByRole("dialog")).textContent).toContain("面板里没有图片大小");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    hostBox.width = 440;
    act(() => resize(root().parentElement!));
    expect(corner()).toBeNull();
    fireEvent.click(within(nav()).getByRole("button", { name: "pixiv 账号 Mika" }));
    expect((await screen.findByRole("dialog")).textContent).toContain("面板里有图片大小");
  });

  it("Dock 不因浮岛左移或上抬", () => {
    hostBox.width = 700;
    const { root } = renderDock({ density: density() });
    expect(root().style.getPropertyValue("bottom")).toBe("");
    expect(root().style.getPropertyValue("left")).toBe("");
    expect(root().hasAttribute("data-lift")).toBe(false);
  });

  it("查看器开着时浮岛让开：不能点、读屏不读", () => {
    renderDock({ density: density(), viewerOpen: true });
    expect(corner()?.dataset.away).toBe("true");
    expect(corner()?.getAttribute("aria-hidden")).toBe("true");
    expect(corner()?.hasAttribute("inert")).toBe(true);
  });

  it("不给图片大小时不放浮岛", () => {
    renderDock();
    expect(corner()).toBeNull();
  });
});

describe("打标圆钮与图片大小排成一组（#175）", () => {
  const badge = () => document.querySelector<HTMLElement>(".k-tagging-activity");
  const group = () => document.querySelector<HTMLElement>(".pw-density");
  /** 主窗口的打标反馈里有一个圆钮（暂停中）；Dock 放在它里面。 */
  async function renderWithTagging(width: number, viewerOpen = false) {
    hostBox.width = width;
    fakeBackend.typed({ tagging_status: { state: "paused" } });
    render(
      <TaggingFeedbackProvider onOpenSettings={vi.fn()}>
        <div className="host pw-main">
          <CompassDock {...dockProps({ density: { value: 240, onCommit: vi.fn() } })} viewerOpen={viewerOpen} />
        </div>
      </TaggingFeedbackProvider>,
    );
    await waitFor(() => expect(badge()).not.toBeNull());
  }

  it.each([
    [1200, "slider", true],
    [700, "knob", true],
    [500, "menu", false],
  ])("主区 %i：圆钮在图片大小左边，图片大小是 %s 档", async (width, tier, density) => {
    await renderWithTagging(width);
    expect(group()?.dataset.tier).toBe(tier);
    expect(group()?.firstElementChild?.classList.contains("pw-tagging-slot")).toBe(true);
    expect(group()?.contains(badge())).toBe(true);
    const slot = group()?.querySelector<HTMLElement>(".k-density-slot") ?? null;
    expect(slot !== null).toBe(density);
    // 左边挨着打标圆钮：滑条往上升，不盖住它。
    if (slot) {
      fireEvent.mouseEnter(slot);
      expect(slot.hasAttribute("data-rising")).toBe(true);
    }
  });

  it("连圆钮也放不下时升到 Dock 上方，图片大小在账号面板里", async () => {
    await renderWithTagging(440);
    expect(group()).toBeNull();
    const raised = document.querySelector<HTMLElement>(".pw-tagging[data-raised]");
    expect(raised?.contains(badge())).toBe(true);
  });

  it("查看器开着时圆钮随那一组让开：不能点、读屏不读", async () => {
    await renderWithTagging(1200, true);
    expect(group()?.dataset.away).toBe("true");
    expect(group()?.hasAttribute("inert")).toBe(true);
  });

  it("没有主窗口的打标反馈时不放圆钮，门槛不变", () => {
    hostBox.width = 500;
    renderDock({ density: { value: 240, onCommit: vi.fn() } });
    expect(group()?.dataset.tier).toBe("knob");
    expect(badge()).toBeNull();
  });
});
