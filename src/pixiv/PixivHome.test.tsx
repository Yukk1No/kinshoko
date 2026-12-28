import { ArtistVisit } from "../subscriptions/artistJump";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { homeBackend } from "./PixivHome.fixtures";
import { forgetPageSizes } from "./pageSizes";
import { PixivHome } from "./PixivHome";
import { queryViewer, viewer, viewerImage, viewerIndex, viewerTitle } from "./PixivViewer.fixtures";

// 托盘打开前要读各页预览图的尺寸（#734）；jsdom 不读图。
vi.mock("./imageSize", () => ({ loadImageSize: async () => ({ width: 800, height: 600 }) }));

// 应用内浏览（#461 第 2 步，#733）：新作与推荐各是一面墙，选择与打开同图片墙，详情面板手动开合，安全模式藏起 R-18。

let fake: ReturnType<typeof homeBackend>;
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  forgetPageSizes();
  fake = homeBackend();
});
afterEach(cleanup);

describe("订阅页主区", () => {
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
    // 与图片页同一个查看器：顶栏返回、作品名、序号。原图经后端转发，不先收进图库。
    expect(viewerTitle()).toBe("作品1");
    expect(viewerIndex()).toMatch(/^1 \/ \d+$/);
    expect(viewerImage()?.getAttribute("src")).toContain("img-original/1_p0.png");
    expect(fake.calls("subscription_collect")).toHaveLength(0);
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(queryViewer()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("option", { name: "作品1，画师" })));
    expect(screen.getByRole("option", { name: "作品1，画师" }).getAttribute("aria-selected")).toBe("true");

    // 一摞按 Enter 开托盘，不直接看大图（同图片墙的图集）。
    fireEvent.keyDown(screen.getByRole("option", { name: "作品3，画师" }), { key: "Enter" });
    expect(await screen.findByRole("option", { name: "作品3，第 2 页" })).toBeTruthy();
    expect(queryViewer()).toBeNull();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
  });

  it("选着一件时 Tab 到另一件按 Enter：打开它，Esc 回来焦点与选择都在它上", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.click(await screen.findByRole("option", { name: "作品1，画师" }));
    const other = await screen.findByRole("option", { name: "作品10，画师" });
    other.focus();
    fireEvent.keyDown(other, { key: "Enter" });
    expect(viewerTitle()).toBe("作品10");
    fireEvent.keyDown(viewer(), { key: "Escape" });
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
    expect(viewerTitle()).toBe("作品10");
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

  it("窄工作区里详情面板浮起：主区宽度不变，Esc 和收起按钮都把焦点还给当前格", async () => {
    // jsdom 不排版：这里按真实布局模拟——详情面板一旦不占主区宽度（data-float），墙宽就不变。
    const widthGetter = function (this: HTMLElement) {
      if (this.classList.contains("pw-wall")) {
        const inspector = document.querySelector<HTMLElement>(".pw-inspector");
        const docked = inspector?.dataset.collapsed === "false" && !inspector.hasAttribute("data-float");
        return docked ? 170 : 490;
      }
      return 490;
    };
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: widthGetter });
    render(<PixivHome safe={false} />);
    const card = await screen.findByRole("option", { name: "作品1，画师" });
    const wall = document.querySelector<HTMLElement>(".pw-wall");
    if (!wall) throw new Error("没有墙");
    const width = wall.clientWidth;
    fireEvent.click(card);
    fireEvent.keyDown(document.body, { key: "i" });
    const inspector = screen.getByRole("complementary", { name: "详情" });
    await waitFor(() => expect(inspector.hasAttribute("data-float")).toBe(true));
    expect(wall.clientWidth).toBe(width);

    const collapse = within(inspector).getByRole("button", { name: "收起详情" });
    collapse.focus();
    const composing = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    Object.defineProperty(composing, "isComposing", { value: true });
    fireEvent(collapse, composing);
    expect(inspector.dataset.collapsed).toBe("false");
    fireEvent.keyDown(collapse, { key: "Escape" });
    expect(inspector.dataset.collapsed).toBe("true");
    expect(document.activeElement).toBe(card);

    fireEvent.keyDown(card, { key: "i" });
    const collapseAgain = within(inspector).getByRole("button", { name: "收起详情" });
    collapseAgain.focus();
    fireEvent.click(collapseAgain);
    expect(inspector.dataset.collapsed).toBe("true");
    expect(document.activeElement).toBe(card);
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
    const places = screen.getByRole("toolbar", { name: "订阅去处" });
    await waitFor(() =>
      expect(within(places).getByRole("button", { name: "画师" }).getAttribute("aria-current")).toBe("page"),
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
    expect(labels(menu)).toEqual([
      "打开",
      "在 pixiv 收藏并收图",
      "收进图库",
      "收到别处…",
      "在 pixiv 打开",
      "查看这位画师",
      "关注",
    ]);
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
    expect(labels(menu)).toEqual(["收藏 + 收图", "收进图库", "收到别处…"]);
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
    expect(viewerTitle()).toBe("作品1");
  });

  it("查看这位画师", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.contextMenu(await screen.findByRole("option", { name: "作品1，画师" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "查看这位画师" }));
    const places = screen.getByRole("toolbar", { name: "订阅去处" });
    await waitFor(() =>
      expect(within(places).getByRole("button", { name: "画师" }).getAttribute("aria-current")).toBe("page"),
    );
  });

  it("查看器读原图；先按页序翻完这件作品，再接着墙上的下一件，往回同理；Esc 回到墙", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.keyDown(await screen.findByRole("option", { name: "作品3，画师" }), { key: "Enter" });
    fireEvent.keyDown(await screen.findByRole("option", { name: "作品3，第 1 页" }), { key: "Enter" });
    expect(viewerTitle()).toBe("作品3，第 1 页");
    expect(viewerImage()?.getAttribute("src")).toContain("img-original/3_p0.png");
    // 墙上的顺序是作品1、作品2、作品3（两页）、作品10……：作品3 第 1 页是第 3 页。
    expect(viewerIndex()).toMatch(/^3 \/ /);
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品3，第 2 页");
    expect(viewerIndex()).toMatch(/^4 \/ /);
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品10");
    for (let i = 0; i < 4; i++) fireEvent.keyDown(viewer(), { key: "ArrowLeft" });
    expect(viewerTitle()).toBe("作品1");
    // 第一页再往前没有了（同图片页：上一张按不了）。
    fireEvent.keyDown(viewer(), { key: "ArrowLeft" });
    expect(viewerTitle()).toBe("作品1");
    expect(within(viewer()).getByRole("button", { name: "上一张" }).hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(queryViewer()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("option", { name: "作品1，画师" })));
  });
});

it("直达首屏不挂新作，切漫画保留返回，切去处后不恢复", async () => {
  const back = vi.fn();
  const visit = {
    visitId: 1,
    ownerUserId: "1",
    artist: { userId: "9", name: "画师" },
    from: { via: "artist" as const, libraryId: "L", imageId: "i", cardId: "c", expectedWorkId: "7" },
    back,
    tile: () => null,
  };
  render(
    <ArtistVisit value={visit}>
      <PixivHome safe={false} />
    </ArtistVisit>,
  );
  await waitFor(() => expect(fake.calls("subscription_browse").length).toBeGreaterThan(0));
  expect(fake.calls("subscription_browse").every((c) => (c.args.feed as { kind: string }).kind === "artist")).toBe(
    true,
  );
  fireEvent.click((await screen.findAllByRole("button", { name: "漫画" }))[0]!);
  fireEvent.click(screen.getAllByRole("button", { name: "返回图库" })[0]!);
  expect(back).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "新作" }));
  fireEvent.click(screen.getByRole("button", { name: "画师" }));
  expect(screen.queryByRole("button", { name: "返回图库" })).toBeNull();
  expect(screen.getAllByRole("button", { name: "返回画师" }).length).toBeGreaterThan(0);
});
it("单击整摞与打开后单击一页均显示原作标签", async () => {
  render(<PixivHome safe={false} />);
  const stack = await screen.findByRole("option", { name: "作品3，画师" });
  fireEvent.keyDown(document.body, { key: "i" });
  fireEvent.click(stack);
  const sidebar = screen.getByRole("complementary", { name: "详情" });
  const panel = within(sidebar);
  expect(panel.getByRole("heading", { name: "作品3" })).toBeTruthy();
  expect(panel.getByText("鳴潮")).toBeTruthy();
  expect(panel.getByText("鸣潮同人")).toBeTruthy();
  expect(panel.queryByText("鸣潮")).toBeNull();
  expect(sidebar.querySelector("img, .pw-insp-preview")).toBeNull();
  expect(panel.queryByRole("button", { name: "看全图" })).toBeNull();
  expect(screen.queryByRole("option", { name: "作品3，第 2 页" })).toBeNull();
  fireEvent.click(stack);
  const page = await screen.findByRole("option", { name: "作品3，第 2 页" });
  expect(page.querySelector("img")).toBeTruthy();
  fireEvent.click(page);
  expect(panel.getByRole("heading", { name: "作品3" })).toBeTruthy();
  expect(panel.getByText("鳴潮")).toBeTruthy();
  expect(panel.getByText("鸣潮同人")).toBeTruthy();
  expect(panel.queryByText("鸣潮")).toBeNull();
  expect(sidebar.querySelector("img, .pw-insp-preview")).toBeNull();
  expect(panel.queryByRole("button", { name: "看全图" })).toBeNull();
});
