import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CollectSelection } from "../bindings/CollectSelection";
import type { WorkPages } from "../bindings/WorkPages";
import type { PixivWork } from "../bindings/PixivWork";
import type { SaveDestination } from "../bindings/SaveDestination";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { fakeBackend } from "../test/backend";
import { forgetPageSizes } from "./pageSizes";
import { PixivHome } from "./PixivHome";
import { PixivWall } from "./PixivWall";
import { card, confirmSave, prepare, received, selectedPages, type StoredPages, work } from "./PixivCollect.fixtures";
import { findViewer, viewer, viewerImage, viewerTitle } from "./PixivViewer.fixtures";

// 订阅托盘（#734）：一格一作；点张数开托盘，各页按 pixiv 页序；托盘里的选择、键盘、Esc 与
// 点外部同图片墙的图集托盘；各页的尺寸读好了托盘才打开，托盘外的格子不先按错的比例排再跳。

/** 读预览图尺寸的请求：用例自己决定什么时候读好。 */
const loads: { src: string; done: (size: { width: number; height: number } | null) => void }[] = [];
vi.mock("./imageSize", () => ({
  loadImageSize: (src: string) => new Promise((done) => loads.push({ src, done })),
}));

function finishLoads(size = { width: 800, height: 600 }) {
  act(() => {
    for (const load of loads.splice(0)) load.done(size);
  });
}

const pages = (id: string, count: number) =>
  Array.from({ length: count }, (_, p) => ({
    preview: `https://i.pximg.net/c/540x540_70/img-master/${id}_p${p}.jpg`,
    large: `https://i.pximg.net/c/600x1200_90/img-master/${id}_p${p}.jpg`,
    sourcePage: p,
    original: `https://i.pximg.net/img-original/${id}_p${p}.png`,
  }));

const library = { id: "L", name: "参考库", root: "C:/l" };
const libraries = [{ library, unavailable: null }];
let fake: ReturnType<typeof fakeBackend.typed>;
let stored: StoredPages[];
let works: PixivWork[];

beforeEach(() => {
  prepare();
  forgetPageSizes();
  loads.splice(0);
  stored = [{ workId: "5", libraryId: "L", pages: [0, 2] }];
  works = [
    work("1"),
    work("5", { pages: pages("5", 3), tags: [{ name: "海岸" }, { name: "空" }] }),
    work("6", { pages: pages("6", 2) }),
    work("7", { kind: "animation", pages: [{ ...pages("7", 1)[0], original: null }] }),
    work("8"),
    work("9"),
  ];
  const destination: SaveDestination = { libraryId: "L", folderId: null };
  fake = fakeBackend.typed({
    workspace_directories: {
      status: { revision: "test", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: { all: 0, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    },
    save_memory: () => ({
      importDestination: null,
      newLibraryParent: null,
      pixivDestination: destination,
      subscriptionDestination: null,
      captureDestination: null,
    }),
    subscription_browse: (args) =>
      (args.feed as { kind: string }).kind === "following" ? { works, next: null } : { works: [], next: null },
    subscription_collected: (args) => received(args.works as WorkPages[], stored),
    subscription_set_bookmark: null,
    subscription_collect: (args) => {
      const w = args.work as PixivWork;
      const chosen = selectedPages(w, args.selection as CollectSelection);
      stored.push({ workId: w.id, libraryId: "L", pages: chosen });
      return { collected: chosen.length, already: 0, failed: 0, skipped: false };
    },
  });
});
afterEach(cleanup);

function renderHome(safe = false) {
  const view = render(
    <SaveDestinationProvider safe={false}>
      <PixivHome safe={safe} />
    </SaveDestinationProvider>,
  );
  return {
    ...view,
    rerender: (next: boolean) =>
      view.rerender(
        <SaveDestinationProvider safe={false}>
          <PixivHome safe={next} />
        </SaveDestinationProvider>,
      ),
  };
}

const tray = () => document.querySelector("[data-wall-tray]");
const pageCards = () =>
  screen.queryAllByRole("option", { name: /作品5，第 \d 页/ }).map((o) => o.getAttribute("aria-label"));
const top = (el: HTMLElement) => el.style.top;

async function openTrayOf5() {
  fireEvent.click(await screen.findByRole("button", { name: "3 页" }));
  finishLoads();
  await screen.findByRole("option", { name: "作品5，第 1 页" });
}

describe("订阅墙上的一摞与托盘", () => {
  it("页数按钮只拦截自身激活键，整页快捷键继续冒泡", () => {
    const keys: string[] = [];
    render(
      <div onKeyDown={(e) => keys.push(e.key)}>
        <PixivWall safe={false} sections={[{ key: "artist", works }]} />
      </div>,
    );
    const button = screen.getByRole("button", { name: "3 页" });
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.keyDown(button, { key: " " });
    fireEvent.keyDown(button, { key: "f", ctrlKey: true });
    fireEvent.keyDown(button, { key: "S", ctrlKey: true, shiftKey: true });
    expect(keys).toEqual(["f", "S"]);
    expect(loads).toHaveLength(0);
  });

  it("等尺寸时同一作品换了预览，旧结果不能打开新摞；改名不打断测量", async () => {
    const wall = (item: PixivWork) => <PixivWall safe={false} sections={[{ key: "artist", works: [item] }]} />;
    const view = render(wall(works[2]));
    fireEvent.click(screen.getByRole("button", { name: "2 页" }));
    const old = loads.shift()!;
    const changed = work("6", { pages: pages("60", 2) });
    view.rerender(wall(changed));
    await act(async () => old.done({ width: 100, height: 300 }));
    expect(tray()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "2 页" }));
    expect(loads.map((load) => load.src)).toEqual([expect.stringContaining("60_p1.jpg")]);
    view.rerender(wall({ ...changed, title: "改名" }));
    finishLoads();
    await screen.findByRole("option", { name: "改名，第 2 页" });
    expect(document.activeElement).toBe(card("改名，第 1 页"));
  });

  it.each(["离开结果", "卸载"])("读尺寸时%s又回来，旧请求不再展开，重新点仍能用量好的尺寸", async (how) => {
    const wall = (items: PixivWork[]) => <PixivWall safe={false} sections={[{ key: "artist", works: items }]} />;
    const view = render(wall(works));
    fireEvent.click(screen.getByRole("button", { name: "2 页" }));
    if (how === "卸载") {
      view.unmount();
      render(wall(works));
    } else {
      view.rerender(wall([]));
      view.rerender(wall(works));
    }
    await act(async () => finishLoads());
    expect(tray()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "2 页" }));
    expect(loads).toHaveLength(0);
    expect(tray()).not.toBeNull();
  });

  it("托盘里换了预览，仍显示当前页，关上再开才重新量；页数变了就收起", async () => {
    const wall = (item: PixivWork) => <PixivWall safe={false} sections={[{ key: "artist", works: [item] }]} />;
    const view = render(wall(works[2]));
    const open = () => fireEvent.click(screen.getByRole("button", { name: "2 页" }));
    open();
    finishLoads();
    const first = await screen.findByRole("option", { name: "作品6，第 1 页" });
    view.rerender(wall(work("6", { pages: pages("61", 2) })));
    expect(card("作品6，第 2 页").querySelector("img")?.getAttribute("src")).toContain("61_p1.jpg");
    expect(document.activeElement).toBe(first);
    expect(loads).toHaveLength(0);
    fireEvent.keyDown(first, { key: "Escape" });
    open();
    expect(loads).toHaveLength(1);
    finishLoads();
    await screen.findByRole("option", { name: "作品6，第 2 页" });
    view.rerender(wall(work("6", { pages: pages("6", 3) })));
    expect(tray()).toBeNull();
  });

  it("一页失败时重开只补测这一页，已量好的页保持原来的比例", async () => {
    render(<PixivWall safe={false} sections={[{ key: "artist", works }]} />);
    const open = () => fireEvent.click(screen.getByRole("button", { name: "3 页" }));
    open();
    await act(async () => {
      loads.shift()!.done({ width: 800, height: 400 });
      loads.shift()!.done(null);
    });
    const ratio = () => {
      const { width, height } = card("作品5，第 2 页").style;
      return Number.parseFloat(width) / Number.parseFloat(height);
    };
    expect(ratio()).toBeCloseTo(2);
    fireEvent.keyDown(card("作品5，第 1 页"), { key: "Escape" });
    open();
    expect(loads.map((load) => load.src)).toEqual([expect.stringContaining("5_p2.jpg")]);
    await act(async () => finishLoads());
    expect(ratio()).toBeCloseTo(2);
    fireEvent.keyDown(card("作品5，第 1 页"), { key: "Escape" });
    open();
    expect(loads).toHaveLength(0);
    expect(tray()).not.toBeNull();
  });

  it("新作里开过三页的作品，在推荐里变成两页仍能展开", async () => {
    fake.on("subscription_browse", ({ feed }) => {
      const count = (feed as { kind: string }).kind === "following" ? 3 : 2;
      return { works: [work("100005", { pages: pages("100005", count) })], next: null };
    });
    renderHome();
    fireEvent.click(await screen.findByRole("button", { name: "3 页" }));
    expect(loads).toHaveLength(2);
    finishLoads();
    await screen.findByRole("option", { name: "作品100005，第 3 页" });

    const places = screen.getByRole("toolbar", { name: "订阅去处" });
    const recommend = within(places).getByRole("button", { name: "推荐" });
    fireEvent.pointerDown(recommend);
    expect(tray()).toBeNull();
    fireEvent.click(recommend);
    fireEvent.click(await screen.findByRole("button", { name: "2 页" }));
    expect(loads).toHaveLength(0);
    await screen.findByRole("option", { name: "作品100005，第 2 页" });
    expect(screen.queryByRole("option", { name: "作品100005，第 3 页" })).toBeNull();
  });

  it("多页作品叠成一摞，单页作品与动图不叠", async () => {
    renderHome();
    const stack = await screen.findByRole("option", { name: "作品5，画师" });
    expect(stack.classList.contains("is-stack")).toBe(true);
    expect(stack.querySelectorAll(".k-media-sheet").length).toBe(2);
    expect(card("作品1，画师").classList.contains("is-stack")).toBe(false);
    expect(card("作品7，画师").classList.contains("is-stack")).toBe(false);
    expect(screen.getByRole("button", { name: "2 页" })).toBeTruthy();
  });

  it("点张数先读各页尺寸，读好了才开托盘；读的时候墙不动，张数按钮在转圈", async () => {
    renderHome();
    await screen.findByRole("option", { name: "作品9，画师" });
    const before = top(card("作品9，画师"));
    fireEvent.click(screen.getByRole("button", { name: "3 页" }));
    // 只读第 2、3 页：第 1 页的尺寸 pixiv 给了。
    expect(loads.map((l) => l.src)).toEqual([expect.stringContaining("5_p1.jpg"), expect.stringContaining("5_p2.jpg")]);
    const waiting = screen.getByRole("button", { name: "正在读取各页" });
    expect(waiting.getAttribute("aria-busy")).toBe("true");
    expect(tray()).toBeNull();
    expect(top(card("作品9，画师"))).toBe(before);

    finishLoads();
    expect(await screen.findByRole("option", { name: "作品5，第 1 页" })).toBeTruthy();
    expect(tray()).not.toBeNull();
    expect(pageCards()).toEqual(["作品5，第 1 页", "作品5，第 2 页", "作品5，第 3 页"]);
    // 托盘里的页按页序显示各页的预览图。
    expect(card("作品5，第 3 页").querySelector("img")?.getAttribute("src")).toContain("5_p2.jpg");
    // 焦点落到第 1 页。
    expect(document.activeElement).toBe(card("作品5，第 1 页"));

    // 关上再开：尺寸记下了，不再读，托盘直接开。
    fireEvent.keyDown(card("作品5，第 1 页"), { key: "Escape" });
    expect(tray()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "3 页" }));
    expect(loads).toHaveLength(0);
    expect(tray()).not.toBeNull();
  });

  it("读尺寸时点到别处就不再开托盘", async () => {
    renderHome();
    fireEvent.click(await screen.findByRole("button", { name: "3 页" }));
    fireEvent.pointerDown(card("作品1，画师"));
    finishLoads();
    await waitFor(() => expect(screen.getByRole("button", { name: "3 页" })).toBeTruthy());
    expect(tray()).toBeNull();
  });

  it("读尺寸时用方向键离开这一摞也不再开托盘", async () => {
    renderHome();
    const stack = await screen.findByRole("option", { name: "作品5，画师" });
    stack.focus();
    fireEvent.keyDown(stack, { key: "Enter" });
    expect(screen.getByRole("button", { name: "正在读取各页" })).toBeTruthy();
    fireEvent.keyDown(stack, { key: "ArrowRight" });
    finishLoads();
    await waitFor(() => expect(screen.getByRole("button", { name: "3 页" })).toBeTruthy());
    expect(tray()).toBeNull();
    expect(document.activeElement).not.toBe(stack);
  });

  it("托盘里的选择、Esc 两段与焦点回到这一摞，同图片墙", async () => {
    renderHome();
    await openTrayOf5();
    const selected = () =>
      screen
        .getAllByRole("option")
        .filter((o) => o.getAttribute("aria-selected") === "true")
        .map((o) => o.getAttribute("aria-label"));
    fireEvent.click(card("作品5，第 2 页"));
    expect(selected()).toEqual(["作品5，第 2 页"]);
    fireEvent.click(card("作品5，第 3 页"), { ctrlKey: true });
    expect(selected()).toEqual(["作品5，第 2 页", "作品5，第 3 页"]);
    // 页角的勾也增减选择。
    fireEvent.click(screen.getByRole("checkbox", { name: "第 1 页" }));
    expect(selected()).toEqual(["作品5，第 1 页", "作品5，第 2 页", "作品5，第 3 页"]);
    fireEvent.keyDown(card("作品5，第 2 页"), { key: "Escape" });
    expect(selected()).toEqual([]);
    expect(tray()).not.toBeNull();
    card("作品5，第 2 页").focus();
    fireEvent.keyDown(card("作品5，第 2 页"), { key: "Escape" });
    expect(tray()).toBeNull();
    expect(document.activeElement).toBe(card("作品5，画师"));
  });

  it("点托盘外的作品关托盘并选中它；同一时刻只开一个托盘", async () => {
    renderHome();
    await openTrayOf5();
    fireEvent.click(screen.getByRole("button", { name: "2 页" }));
    finishLoads();
    await screen.findByRole("option", { name: "作品6，第 2 页" });
    expect(pageCards()).toEqual([]);
    expect(document.querySelectorAll("[data-wall-tray]")).toHaveLength(1);

    fireEvent.click(card("作品1，画师"));
    expect(tray()).toBeNull();
    expect(card("作品1，画师").getAttribute("aria-selected")).toBe("true");
  });

  it("作品离开结果时托盘关上", async () => {
    works = works.map((w) => (w.id === "5" ? { ...w, explicit: true } : w));
    const view = renderHome();
    await openTrayOf5();
    // 打开安全模式：pixiv 标为 R-18 的作品5离开墙。
    view.rerender(true);
    expect(tray()).toBeNull();
    expect(screen.queryByRole("option", { name: /作品5/ })).toBeNull();
  });

  it("从托盘的页打开看那一页，回来焦点在那一页，托盘还开着", async () => {
    renderHome();
    await openTrayOf5();
    fireEvent.keyDown(card("作品5，第 3 页"), { key: "Enter" });
    expect(viewerTitle()).toBe("作品5，第 3 页");
    expect(viewerImage()?.getAttribute("src")).toContain("img-original/5_p2.png");
    fireEvent.keyDown(viewer(), { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(card("作品5，第 3 页")));
    expect(tray()).not.toBeNull();
  });

  it("托盘里的页按页显示已收，不带 pixiv 收藏的心形与收藏按钮", async () => {
    renderHome();
    await openTrayOf5();
    const corner = (name: string) => within(card(name));
    await waitFor(() => expect(corner("作品5，第 1 页").queryByRole("img", { name: "已收" })).toBeTruthy());
    expect(corner("作品5，第 2 页").queryByRole("img", { name: "已收" })).toBeNull();
    expect(corner("作品5，第 3 页").queryByRole("img", { name: "已收" })).toBeTruthy();
    expect(document.querySelector(`.pw-card.is-tray-page .pw-bookmarked`)).toBeNull();
    expect(screen.queryByRole("button", { name: "收藏作品5" })).toBeNull();
    // 没收的页右下角是“只收这一页”（卡片的兄弟元素，不进 Tab 顺序）；已收的页没有。
    expect(screen.queryByRole("button", { name: "只收第 1 页" })).toBeNull();
    const only = screen.getByRole("button", { name: "只收第 2 页" });
    expect(only.getAttribute("tabindex")).toBe("-1");
    await waitFor(() => expect(fake.calls("save_memory").length).toBeGreaterThan(0));
    await waitFor(() => expect(fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(only);
    await waitFor(() => expect(fake.calls("subscription_collect")).toHaveLength(1));
    expect(fake.calls("subscription_collect")[0].args.selection).toEqual({ kind: "pages", pages: [1], again: false });
  });

  it.each(["底栏", "右键", "键盘", "详情", "收藏"])("跨作品混选通过%s只收勾选页", async (entry) => {
    stored = [];
    renderHome();
    fireEvent.click(await screen.findByRole("option", { name: "作品1，画师" }));
    await openTrayOf5();
    const page = card("作品5，第 2 页");
    fireEvent.click(page, { ctrlKey: true });
    fireEvent.click(card("作品5，第 3 页"), { ctrlKey: true });
    const dock = screen.getByRole("toolbar", { name: "已选 2 件" });
    if (entry === "右键" || entry === "键盘") {
      if (entry === "键盘") fireEvent.keyDown(page, { key: "F10", shiftKey: true });
      else fireEvent.contextMenu(page);
      const menu = await screen.findByRole("menu", { name: "已选 2 件" });
      fireEvent.click(within(menu).getByRole("menuitem", { name: entry === "键盘" ? "收到别处…" : "收进图库" }));
      if (entry === "键盘") await confirmSave("收进图库");
    } else {
      if (entry === "详情") fireEvent.keyDown(document.body, { key: "i" });
      const area = entry === "详情" ? screen.getByRole("complementary", { name: "详情" }) : dock;
      fireEvent.click(within(area).getByRole("button", { name: entry === "收藏" ? "收藏 + 收图" : "收进图库" }));
      if (entry === "收藏") {
        expect(fake.calls("subscription_set_bookmark")).toHaveLength(0);
        await confirmSave();
      }
    }
    await waitFor(() => expect(fake.calls("subscription_collect")).toHaveLength(2));
    expect(fake.calls("subscription_set_bookmark").map((c) => c.args.illustId)).toEqual(
      entry === "收藏" ? ["1", "5"] : [],
    );
    expect(fake.calls("subscription_collect")[0].args).toMatchObject({
      work: { id: "1" },
      selection: { kind: "all", again: entry === "键盘" },
    });
    expect(fake.calls("subscription_collect")[1].args).toMatchObject({
      work: { id: "5" },
      selection: { kind: "pages", pages: [1, 2], again: entry === "键盘" },
    });
  });

  it.each([1000, 640])("退出选择后 Esc 收起托盘（宽 %i）", async (width) => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
    renderHome();
    await openTrayOf5();
    fireEvent.click(card("作品5，第 2 页"));
    const clear = screen.getByRole("button", { name: "退出选择" });
    clear.focus();
    fireEvent.click(clear);
    expect(document.activeElement).toBe(card("作品5，第 2 页"));
    expect(tray()).not.toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(tray()).toBeNull();
  });

  it.each(["收进图库", "收到别处…"])("按下底部的%s不关托盘，点击只收选中的第 2、4 页", async (action) => {
    works = [work("5", { pages: pages("5", 4) })];
    renderHome();
    fireEvent.click(await screen.findByRole("button", { name: "4 页" }));
    finishLoads();
    fireEvent.click(await screen.findByRole("option", { name: "作品5，第 2 页" }));
    fireEvent.click(card("作品5，第 4 页"), { ctrlKey: true });
    const dock = screen.getByRole("toolbar", { name: "已选 2 页" });
    const collect = within(dock).getByRole("button", { name: action });

    // jsdom 默认坐标都为零，底栏和上一张页卡点在同一点会触发墙的双击判定。
    fireEvent.pointerDown(collect, { clientX: 500, clientY: 740 });
    expect(tray()).not.toBeNull();
    fireEvent.pointerUp(collect);
    expect(fake.calls("subscription_collect")).toHaveLength(0);
    fireEvent.click(collect);

    if (action === "收到别处…") {
      const dialog = await screen.findByRole("dialog", { name: "收进哪里" });
      expect(fake.calls("subscription_collect")).toHaveLength(0);
      fireEvent.click(within(dialog).getByRole("button", { name: "收进图库" }));
    }
    await waitFor(() => expect(fake.calls("subscription_collect")).toHaveLength(1));
    expect(fake.calls("subscription_collect")[0].args).toMatchObject({
      work: { id: "5" },
      selection: { kind: "pages", pages: [1, 3], again: action === "收到别处…" },
      destination: { libraryId: "L", folderId: null },
    });
  });

  it("详情面板随托盘里选中的页更新，“只收这一页”只收那一页", async () => {
    renderHome();
    await openTrayOf5();
    fireEvent.click(card("作品5，第 2 页"));
    fireEvent.keyDown(document.body, { key: "i" });
    const panel = screen.getByRole("complementary", { name: "详情" });
    expect(within(panel).getByRole("heading", { name: "作品5" })).toBeTruthy();
    expect(within(panel).getByText("第 2 页，共 3 页")).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "只收这一页" })).toBeTruthy();
    expect(within(panel).getByText("已收 2 / 3 页")).toBeTruthy();
    const tags = panel.querySelector(".tag-panel ul")?.textContent;
    expect(tags).toBe("海岸空");
    expect(within(panel).getByRole("button", { name: "整件作品，在 pixiv 收藏" })).toBeTruthy();

    fireEvent.click(card("作品5，第 3 页"));
    expect(within(panel).getByText("第 3 页，共 3 页")).toBeTruthy();
    expect(within(panel).getByText("本页已收")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "只收这一页" })).toBeNull();
    expect(panel.querySelector(".tag-panel ul")?.textContent).toBe(tags);
    fireEvent.click(card("作品5，第 2 页"));
    fireEvent.click(card("作品5，第 1 页"));
    expect(within(panel).getByText("第 1 页，共 3 页")).toBeTruthy();
    expect(within(panel).getByText("本页已收")).toBeTruthy();
    expect(within(panel).getByRole("heading", { name: "作品5" })).toBeTruthy();
    expect(panel.querySelector(".tag-panel ul")?.textContent).toBe(tags);

    fireEvent.click(card("作品5，第 2 页"));
    fireEvent.click(within(panel).getByRole("button", { name: "只收这一页" }));
    await waitFor(() => expect(fake.calls("subscription_collect")).toHaveLength(1));
    expect(fake.calls("subscription_collect")[0].args.selection).toMatchObject({ kind: "pages", pages: [1] });
    await waitFor(() => expect(within(panel).getByText("全部已收")).toBeTruthy());

    // 几页时显示页数；托盘关上后选中的是这一摞，详情回到整件作品。
    fireEvent.click(card("作品5，第 3 页"), { ctrlKey: true });
    expect(within(panel).getByRole("heading", { name: "已选 2 页" })).toBeTruthy();
    fireEvent.click(card("作品5，第 1 页"));
    fireEvent.keyDown(card("作品5，第 1 页"), { key: "Escape" });
    fireEvent.keyDown(card("作品5，第 1 页"), { key: "Escape" });
    expect(tray()).toBeNull();
    fireEvent.click(card("作品5，画师"));
    expect(within(panel).getByRole("heading", { name: "作品5" })).toBeTruthy();
  });
  it("单页作品右键打开仍标 Enter", async () => {
    renderHome();
    fireEvent.contextMenu(await screen.findByRole("option", { name: "作品1，画师" }));
    const menu = await screen.findByRole("menu", { name: "作品1，画师" });
    expect(within(menu).getByRole("menuitem", { name: /^打开/ }).textContent).toBe("打开Enter");
  });

  it("右键一摞“打开”从第 1 页看，回来焦点在这一摞；右键托盘里的页是按页的菜单", async () => {
    renderHome();
    const labels = (menu: HTMLElement) =>
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.querySelector(".k-item-label")?.textContent);
    fireEvent.contextMenu(await screen.findByRole("option", { name: "作品5，画师" }));
    let menu = await screen.findByRole("menu", { name: "作品5，画师" });
    const open = within(menu).getByRole("menuitem", { name: /^打开/ });
    expect(open.textContent).toBe("打开");
    fireEvent.click(open);
    await findViewer();
    expect(viewerTitle()).toBe("作品5，第 1 页");
    expect(tray()).toBeNull();
    fireEvent.keyDown(viewer(), { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(card("作品5，画师")));

    await openTrayOf5();
    fireEvent.contextMenu(card("作品5，第 2 页"));
    menu = await screen.findByRole("menu", { name: "作品5，第 2 页" });
    expect(within(menu).getByRole("menuitem", { name: /^打开/ }).textContent).toBe("打开Enter");
    expect(labels(menu)).toEqual(["打开", "只收这一页", "收到别处…", "在 pixiv 打开"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /只收这一页/ }));
    await waitFor(() => expect(fake.calls("subscription_collect")).toHaveLength(1));
    expect(fake.calls("subscription_collect")[0].args.selection).toMatchObject({ kind: "pages", pages: [1] });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // 几页：菜单是这几页的收图，没有打开。
    fireEvent.click(card("作品5，第 1 页"));
    fireEvent.click(card("作品5，第 3 页"), { ctrlKey: true });
    fireEvent.contextMenu(card("作品5，第 3 页"));
    menu = await screen.findByRole("menu", { name: "已选 2 页" });
    expect(labels(menu)).toEqual(["再收一次", "收到别处…", "在 pixiv 打开"]);
  });

  it("托盘里读不出来的那一页写明无法显示，读屏也读得到；别的页不受影响，再读到就恢复", async () => {
    renderHome();
    await openTrayOf5();
    const second = card("作品5，第 2 页");
    const img = second.querySelector("img")!;
    fireEvent.error(img);
    expect(second.querySelector(".pw-card-error")?.textContent).toBe("无法显示图片");
    expect(second.getAttribute("aria-description")).toBe("无法显示图片");
    expect(document.querySelectorAll(".pw-card-error")).toHaveLength(1);
    // 仍能选中，角上的收图箭头还在。
    fireEvent.click(second);
    expect(second.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: "只收第 2 页" })).toBeTruthy();

    const retry = second.querySelector("img")!;
    expect(retry).not.toBe(img);
    expect(retry.src).toBe(img.src);
    fireEvent.load(retry);
    expect(second.querySelector(".pw-card-error")).toBeNull();
    expect(second.hasAttribute("aria-description")).toBe(false);
  });
});

it("托盘取消后不再派发排队的预览", async () => {
  const item = work("20", { pages: pages("20", 20) });
  render(<PixivWall safe={false} sections={[{ key: "artist", works: [item] }]} />);
  fireEvent.click(screen.getByRole("button", { name: "20 页" }));
  expect(loads).toHaveLength(6);
  fireEvent.keyDown(document, { key: "Escape" });
  await act(async () => finishLoads());
  expect(loads).toHaveLength(0);
  expect(tray()).toBeNull();
});
