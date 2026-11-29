import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { PixivWork } from "../bindings/PixivWork";
import type { WorksPage } from "../bindings/WorksPage";
import { type FakeBackend, fakeBackend } from "../test/backend";
import { forgetPageSizes } from "./pageSizes";
import { PixivHome } from "./PixivHome";

// 托盘打开前要读各页预览图的尺寸（#734）；jsdom 不读图。
vi.mock("./imageSize", () => ({ loadImageSize: async () => ({ width: 800, height: 600 }) }));

// 应用内浏览（#461 第 2 步，#733）：先新作后推荐，选择与打开同图片墙，详情面板手动开合，安全模式藏起 R-18。

function work(id: string, extra: Partial<PixivWork> = {}): PixivWork {
  const page = {
    preview: `https://i.pximg.net/c/540x540_70/img-master/${id}_p0.jpg`,
    large: `https://i.pximg.net/c/600x1200_90/img-master/${id}_p0.jpg`,
    original: `https://i.pximg.net/img-original/${id}_p0.png`,
  };
  return {
    id,
    kind: "illustration",
    title: `作品${id}`,
    artist: { userId: "9", name: "画师" },
    tags: ["オリジナル"],
    explicit: false,
    width: 1000,
    height: 1400,
    pages: [page],
    postedAt: 0,
    bookmarked: false,
    followed: false,
    pageUrl: `https://www.pixiv.net/artworks/${id}`,
    ...extra,
  };
}

let fake: FakeBackend;
let recommendedPages: number;
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  forgetPageSizes();
  recommendedPages = 0;
  fake = fakeBackend({
    subscription_browse: (args) => {
      const feed = args.feed as { kind: string };
      if (feed.kind === "following")
        return {
          works: [
            work("1"),
            work("2", { explicit: true }),
            work("3", { pages: [work("3").pages[0], work("3").pages[0]] }),
          ],
          next: "https://app-api.pixiv.net/v2/illust/follow?offset=30",
        } satisfies WorksPage;
      recommendedPages += 1;
      const base = recommendedPages * 10;
      return {
        works: [work(String(base)), work(String(base + 1)), work("1")],
        next: recommendedPages < 3 ? `https://app-api.pixiv.net/v1/illust/recommended?offset=${base}` : null,
      } satisfies WorksPage;
    },
  });
});
afterEach(cleanup);

describe("订阅页主区", () => {
  it("新作只读一页，读完接着读推荐；推荐里和新作重复的作品不再出现", async () => {
    render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品10，画师" });
    const calls = fake.calls("subscription_browse").map((c) => (c.args.feed as { kind: string }).kind);
    expect(calls.slice(0, 2)).toEqual(["following", "recommended"]);
    expect(calls.filter((k) => k === "following")).toHaveLength(1);
    expect(screen.getAllByRole("option", { name: "作品1，画师" })).toHaveLength(1);
    // 多页作品叠成一摞，左上角是张数按钮（#734）。
    expect(screen.getByRole("option", { name: "作品3，画师" }).classList.contains("is-stack")).toBe(true);
    expect(screen.getByRole("button", { name: "2 页" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "作品1，画师" }).classList.contains("is-stack")).toBe(false);
  });

  it("安全模式开着时不显示 R-18 作品", async () => {
    const { rerender } = render(<PixivHome safe />);
    await screen.findByRole("option", { name: "作品1，画师" });
    expect(screen.queryByRole("option", { name: "作品2，画师" })).toBeNull();
    rerender(<PixivHome safe={false} />);
    expect(screen.getByRole("option", { name: "作品2，画师" })).toBeTruthy();
  });

  it("单击只选中，墙不插入展开格也不滚动；再单击、Enter 打开大图，Esc 回来焦点回到原作品", async () => {
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof HTMLElement.prototype.scrollTo;
    render(<PixivHome safe={false} />);
    const card = await screen.findByRole("option", { name: "作品1，画师" });
    const wall = document.querySelector<HTMLElement>(".pw-wall");
    if (!wall) throw new Error("没有墙");
    fireEvent.click(card);
    expect(card.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector(".pw-band")).toBeNull();
    expect(scrollTo).not.toHaveBeenCalled();
    expect(wall.scrollTop).toBe(0);
    // 详情面板不因选中而打开。
    expect(screen.queryByRole("complementary", { name: "详情" })).toBeNull();

    fireEvent.click(card);
    const full = screen.getByRole("group", { name: "第 1 页，共 1 页" });
    expect(full.querySelector("img")?.getAttribute("src")).toContain("img-original/1_p0.png");
    fireEvent.keyDown(full, { key: "Escape" });
    expect(screen.queryByRole("group", { name: /共 1 页/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("option", { name: "作品1，画师" })));
    expect(screen.getByRole("option", { name: "作品1，画师" }).getAttribute("aria-selected")).toBe("true");

    // 一摞按 Enter 开托盘，不直接看大图（同图片墙的图集）。
    fireEvent.keyDown(screen.getByRole("option", { name: "作品3，画师" }), { key: "Enter" });
    expect(await screen.findByRole("option", { name: "作品3，第 2 页" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: /共 2 页/ })).toBeNull();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
  });

  it("选着一件时 Tab 到另一件按 Enter：打开它，Esc 回来焦点与选择都在它上", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.click(await screen.findByRole("option", { name: "作品1，画师" }));
    const other = await screen.findByRole("option", { name: "作品10，画师" });
    other.focus();
    fireEvent.keyDown(other, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("group", { name: "第 1 页，共 1 页" }), { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("option", { name: "作品10，画师" })));
    expect(screen.getByRole("option", { name: "作品10，画师" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("option", { name: "作品1，画师" }).getAttribute("aria-selected")).toBe("false");
  });

  it("双击没选中的作品直接打开大图", async () => {
    render(<PixivHome safe={false} />);
    const card = await screen.findByRole("option", { name: "作品10，画师" });
    const press = (target: Element) => {
      const at = { clientX: 40, clientY: 40, button: 0 };
      fireEvent.pointerDown(target, at);
      fireEvent.mouseDown(target, at);
      fireEvent.pointerUp(target, at);
      fireEvent.mouseUp(target, at);
      fireEvent.click(target, at);
    };
    press(card);
    press(card);
    expect(screen.getByRole("group", { name: "第 1 页，共 1 页" })).toBeTruthy();
  });

  it("Ctrl、Shift、Ctrl+A、方向键与空白处点击同图片墙", async () => {
    render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品11，画师" });
    const selected = () =>
      screen
        .getAllByRole("option")
        .filter((option) => option.getAttribute("aria-selected") === "true")
        .map((option) => option.getAttribute("aria-label"));
    const card = (name: string) => screen.getByRole("option", { name });
    fireEvent.click(card("作品1，画师"));
    fireEvent.click(card("作品3，画师"), { ctrlKey: true });
    expect(selected()).toEqual(["作品1，画师", "作品3，画师"]);
    fireEvent.click(card("作品10，画师"), { shiftKey: true });
    expect(selected()).toEqual(["作品3，画师", "作品10，画师"]);
    fireEvent.keyDown(card("作品3，画师"), { key: "a", ctrlKey: true });
    expect(selected()).toHaveLength(screen.getAllByRole("option").length);
    fireEvent.click(document.querySelector(".pw-canvas") as HTMLElement);
    expect(selected()).toEqual([]);
    fireEvent.click(card("作品1，画师"));
    fireEvent.keyDown(card("作品1，画师"), { key: "ArrowRight" });
    expect(selected()).toEqual(["作品2，画师"]);
    expect(document.activeElement).toBe(card("作品2，画师"));
  });

  it("I 键开合详情面板；开着时跟着选择换，多选时显示件数", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.click(await screen.findByRole("option", { name: "作品1，画师" }));
    fireEvent.keyDown(document.body, { key: "i" });
    const panel = screen.getByRole("complementary", { name: "详情" });
    expect(within(panel).getByRole("heading", { name: "作品1" })).toBeTruthy();
    expect(within(panel).getByText("オリジナル")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "在 pixiv 打开" }).getAttribute("href")).toBe(
      "https://www.pixiv.net/artworks/1",
    );
    fireEvent.click(screen.getByRole("option", { name: "作品3，画师" }));
    expect(within(panel).getByRole("heading", { name: "作品3" })).toBeTruthy();
    expect(within(panel).getByText("2 页")).toBeTruthy();
    fireEvent.click(screen.getByRole("option", { name: "作品1，画师" }), { ctrlKey: true });
    expect(within(panel).getByText("已选 2 件")).toBeTruthy();
    // 详情里的画师名进入这位画师的作品页。
    fireEvent.click(screen.getByRole("option", { name: "作品1，画师" }));
    fireEvent.click(within(panel).getByRole("button", { name: "画师" }));
    const places = screen.getByRole("group", { name: "订阅去处" });
    await waitFor(() =>
      expect(within(places).getByRole("button", { name: "画师" }).getAttribute("aria-pressed")).toBe("true"),
    );
    fireEvent.keyDown(document.body, { key: "i" });
    expect(screen.queryByRole("complementary", { name: "详情" })).toBeNull();
  });

  it("打开安全模式时选中的 R-18 作品离开详情面板", async () => {
    const view = render(<PixivHome safe={false} />);
    fireEvent.click(await screen.findByRole("option", { name: "作品2，画师" }));
    fireEvent.keyDown(document.body, { key: "i" });
    const panel = screen.getByRole("complementary", { name: "详情" });
    expect(within(panel).getByRole("heading", { name: "作品2" })).toBeTruthy();
    view.rerender(<PixivHome safe />);
    expect(screen.queryByRole("option", { name: "作品2，画师" })).toBeNull();
    expect(within(panel).queryByRole("heading", { name: "作品2" })).toBeNull();
    expect(within(panel).getByRole("note")).toBeTruthy();
  });

  it("右键菜单跟着选择：一件作品、几件作品与空白处", async () => {
    render(<PixivHome safe={false} />);
    const labels = (menu: HTMLElement) =>
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.querySelector(".k-item-label")?.textContent);
    fireEvent.contextMenu(await screen.findByRole("option", { name: "作品1，画师" }));
    let menu = await screen.findByRole("menu", { name: "作品1，画师" });
    expect(labels(menu)).toEqual(["打开", "收藏", "收进图库", "收到别处…", "在 pixiv 打开", "查看这位画师", "关注"]);
    expect(within(menu).getByRole("menuitemcheckbox", { name: /详情/ }).getAttribute("aria-checked")).toBe("false");
    // 右键的作品成了选择。
    expect(screen.getByRole("option", { name: "作品1，画师", hidden: true }).getAttribute("aria-selected")).toBe(
      "true",
    );
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "在 pixiv 打开" }));
    expect(open).toHaveBeenCalledWith("https://www.pixiv.net/artworks/1", "_blank", "noreferrer");
    open.mockRestore();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.click(screen.getByRole("option", { name: "作品3，画师" }), { ctrlKey: true });
    fireEvent.contextMenu(screen.getByRole("option", { name: "作品3，画师" }));
    menu = await screen.findByRole("menu", { name: "已选 2 件" });
    expect(labels(menu)).toEqual(["收藏", "收进图库"]);
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: /详情/ }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getByRole("complementary", { name: "详情" })).toBeTruthy();

    fireEvent.contextMenu(document.querySelector(".pw-canvas") as HTMLElement);
    menu = await screen.findByRole("menu", { name: "pixiv 作品" });
    expect(labels(menu)).toEqual(["全选"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /全选/ }));
    await waitFor(() =>
      expect(screen.getAllByRole("option").every((option) => option.getAttribute("aria-selected") === "true")).toBe(
        true,
      ),
    );

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    // 只右键一件：先单选它。
    fireEvent.click(screen.getByRole("option", { name: "作品1，画师" }));
    fireEvent.contextMenu(screen.getByRole("option", { name: "作品1，画师" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^打开/ }));
    expect(screen.getByRole("group", { name: "第 1 页，共 1 页" })).toBeTruthy();
  });

  it("查看这位画师", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.contextMenu(await screen.findByRole("option", { name: "作品1，画师" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "查看这位画师" }));
    const places = screen.getByRole("group", { name: "订阅去处" });
    await waitFor(() =>
      expect(within(places).getByRole("button", { name: "画师" }).getAttribute("aria-pressed")).toBe("true"),
    );
  });

  it("大图读原图，左右在作品内翻页；Esc 回到墙", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.keyDown(await screen.findByRole("option", { name: "作品3，画师" }), { key: "Enter" });
    fireEvent.keyDown(await screen.findByRole("option", { name: "作品3，第 1 页" }), { key: "Enter" });
    const full = screen.getByRole("group", { name: "第 1 页，共 2 页" });
    expect(full.querySelector("img")?.getAttribute("src")).toContain("img-original/3_p0.png");
    fireEvent.keyDown(full, { key: "ArrowRight" });
    expect(screen.getByRole("group", { name: "第 2 页，共 2 页" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("group", { name: "第 2 页，共 2 页" }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: /共 2 页/ })).toBeNull();
  });

  it("滚到墙底附近时读推荐的下一页，读到底就停", async () => {
    render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品10，画师" });
    const wall = document.querySelector<HTMLElement>(".pw-wall");
    if (!wall) throw new Error("没有墙");
    // 上一页还在读时的滚动不算数，所以一直滚到读满三页，不按固定次数（CI 慢的时候固定四次会少读一页）。
    for (let i = 0; i < 50 && recommendedPages < 3; i++) {
      await act(async () => {
        wall.scrollTop = 100_000;
        fireEvent.scroll(wall);
        await new Promise((done) => setTimeout(done, 10));
      });
    }
    expect(recommendedPages).toBe(3);
    await act(async () => {
      fireEvent.scroll(wall);
    });
    expect(fake.calls("subscription_browse")).toHaveLength(4);
  });

  it("读不了时说明原因，可以重试", async () => {
    fake.on("subscription_browse", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    render(<PixivHome safe={false} />);
    const retry = await screen.findByRole("button", { name: "重试" });
    expect(screen.getByRole("status").textContent).toContain("读取失败");
    fake.on("subscription_browse", { works: [work("5")], next: null });
    fireEvent.click(retry);
    await screen.findByRole("option", { name: "作品5，画师" });
  });
});
