import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PixivWork } from "../bindings/PixivWork";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { status } from "../subscriptions/subscriptions.fixtures";
import { resize } from "../test/platform";
import { ToastProvider } from "../ui/Toast";
import { card, db, prepare, setup, work } from "./PixivCollect.fixtures";
import { PixivHome } from "./PixivHome";
import { forgetPageSizes } from "./pageSizes";
import { SubscriptionsMain } from "./SubscriptionsMain";
import { queryViewer, viewer, viewerImage, viewerTitle } from "./PixivViewer.fixtures";

// 订阅页的查看器接入查看器层（#1107）：从格子飞出、飞回格子，找不到格子时淡入淡出，同图片页。

/** 读预览图尺寸的请求（开托盘要用）：用例自己决定什么时候读好。 */
const loads: { done: (size: { width: number; height: number } | null) => void }[] = [];
vi.mock("./imageSize", () => ({
  loadImageSize: () => new Promise((done) => loads.push({ done })),
}));

const LANDED = { timeout: 4000 };
/** 墙上各格此刻的位置（窗口坐标），按格子 id；没写的在 (10, 20)，都在视口里。 */
const rects = new Map<string, DOMRect>();
const page = (id: string, p: number) => ({
  ...work(id).pages[0],
  preview: `https://i.pximg.net/c/540x540_70/img-master/${id}_p${p}.jpg`,
  sourcePage: p,
  original: `https://i.pximg.net/img-original/${id}_p${p}.png`,
});
const pages = (id: string, count: number) => Array.from({ length: count }, (_, p) => page(id, p));

let works: PixivWork[];

beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(140);
  prepare();
  forgetPageSizes();
  loads.splice(0);
  rects.clear();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const id = this.dataset.wallItem;
    if (id === undefined) return new DOMRect(0, 0, 1000, 800);
    return rects.get(id) ?? new DOMRect(10, 20, 100, 140);
  });
  setup({ libraryId: "L", folderId: null });
  works = [work("1"), work("2", { explicit: true }), work("5", { pages: pages("5", 3) })];
  db.fake.on("subscription_browse", (args) =>
    args.feed.kind === "following" ? { works, next: null } : { works: [], next: null },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty("--t");
  document.documentElement.style.removeProperty("--t-fast");
});

function renderHome(safe = false) {
  const view = render(
    <SaveDestinationProvider safe={false}>
      <PixivHome safe={safe} />
    </SaveDestinationProvider>,
  );
  return {
    safe: (next: boolean) =>
      view.rerender(
        <SaveDestinationProvider safe={false}>
          <PixivHome safe={next} />
        </SaveDestinationProvider>,
      ),
  };
}

const flier = () => document.querySelector<HTMLElement>(".viewer-flier");
const tileOf = (name: string) => card(name).closest<HTMLElement>("[data-wall-item]")!;
const closeButtons = () => document.querySelectorAll(".k-win-btn.is-close").length;
const enter = async (name: string) => fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" });

async function measurePreviews() {
  await act(async () => {
    for (const load of loads.splice(0)) load.done({ width: 800, height: 600 });
  });
}

async function openTrayOf5() {
  fireEvent.click(await screen.findByRole("button", { name: "3 页" }));
  await measurePreviews();
  await screen.findByRole("option", { name: "作品5，第 1 页" });
}

describe("订阅墙的开合", () => {
  it("从格子飞出、飞回那一格；整个过程窗口按钮只有一套", async () => {
    db.fake.on("subscriptions", []);
    db.fake.on("subscription_mark_seen", null);
    render(
      <ToastProvider>
        <SaveDestinationProvider safe={false}>
          <SubscriptionsMain
            status={status()}
            onStatus={() => {}}
            safe={false}
            onOpenSettings={() => {}}
            density={{ value: 240, onCommit: () => {} }}
          />
        </SaveDestinationProvider>
      </ToastProvider>,
    );
    const counts: number[] = [];
    const watch = new MutationObserver(() => counts.push(closeButtons()));
    watch.observe(document.body, { childList: true, subtree: true, attributes: true });

    await enter("作品1，画师");
    const tile = tileOf("作品1，画师");
    expect(viewer().dataset.flight).toBe("fly-in");
    expect(flier()!.style.left).toBe("10px");
    expect(flier()!.style.top).toBe("20px");
    expect(tile.dataset.flying).toBe("");
    await waitFor(() => expect(viewer().dataset.flight).toBeUndefined(), LANDED);

    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(viewer().dataset.flight).toBe("land");
    expect(flier()).not.toBeNull();
    await waitFor(() => expect(queryViewer()).toBeNull(), LANDED);
    expect(flier()).toBeNull();
    expect(tile.dataset.flying).toBeUndefined();
    watch.disconnect();

    expect(closeButtons()).toBe(1);
    expect(counts.length).toBeGreaterThan(0);
    expect(new Set(counts)).toEqual(new Set([1]));
  });

  it("飞行元素代替舞台上的图：飞出、飞回途中预览图与原图都藏着", async () => {
    renderHome();
    await enter("作品1，画师");
    const bitmaps = () =>
      [...viewer().querySelectorAll<HTMLImageElement>(".viewer-stand-in, img.viewer-image")].map(
        (img) => img.style.visibility,
      );
    expect(flier()).not.toBeNull();
    expect(bitmaps().length).toBeGreaterThan(0);
    expect(new Set(bitmaps())).toEqual(new Set(["hidden"]));
    await waitFor(() => expect(viewer().dataset.flight).toBeUndefined(), LANDED);
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(flier()).not.toBeNull();
    expect(new Set(bitmaps())).toEqual(new Set(["hidden"]));
  });

  it("翻到下一件并翻转放大，退回新格子后可以立即回车重开", async () => {
    renderHome();
    await enter("作品1，画师");
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    const second = tileOf("作品2，画师");
    rects.set(second.dataset.wallItem!, new DOMRect(340, 260, 100, 140));
    fireEvent.keyDown(viewer(), { key: "h" });
    fireEvent.keyDown(viewer(), { key: "=" });
    fireEvent.keyDown(viewer(), { key: "Escape" });
    const old = flier()!;
    expect(old.style.left).toBe("340px");
    expect(old.style.top).toBe("260px");
    expect(old.querySelector("img")!.style.transform).toBe("scaleX(-1)");
    expect(second.dataset.flying).toBe("");
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "Enter" });
    expect(old.isConnected).toBe(false);
    expect(viewer().dataset.flight).toBe("fly-in");
    expect(document.querySelectorAll(".viewer-flier")).toHaveLength(1);
  });

  it("关上途中滚动订阅墙：落点跟着格子走", async () => {
    renderHome();
    await enter("作品1，画师");
    await waitFor(() => expect(viewer().dataset.flight).toBeUndefined(), LANDED);
    fireEvent.keyDown(viewer(), { key: "Escape" });
    const flying = flier()!;
    const transforms: string[] = [];
    const watch = new MutationObserver(() => transforms.push(flying.style.transform));
    watch.observe(flying, { attributes: true, attributeFilter: ["style"] });

    rects.set(tileOf("作品1，画师").dataset.wallItem!, new DOMRect(10, -40, 100, 140));
    fireEvent.scroll(document.querySelector("[data-wall-scroller]")!);
    await waitFor(() => expect(queryViewer()).toBeNull(), LANDED);
    watch.disconnect();
    expect(transforms.at(-1)).toMatch(/translateY\(-60px\)/);
  });

  it("关上途中滚动详情面板这类别处：落点不变", async () => {
    renderHome();
    await enter("作品1，画师");
    await waitFor(() => expect(viewer().dataset.flight).toBeUndefined(), LANDED);
    fireEvent.keyDown(viewer(), { key: "Escape" });
    const flying = flier()!;
    const transforms: string[] = [];
    const watch = new MutationObserver(() => transforms.push(flying.style.transform));
    watch.observe(flying, { attributes: true, attributeFilter: ["style"] });

    rects.set(tileOf("作品1，画师").dataset.wallItem!, new DOMRect(10, -40, 100, 140));
    const panel = document.createElement("div");
    document.body.append(panel);
    fireEvent.scroll(panel);
    await waitFor(() => expect(queryViewer()).toBeNull(), LANDED);
    watch.disconnect();
    panel.remove();
    expect(transforms.some((value) => /translateY\(-60px\)/.test(value))).toBe(false);
  });

  it("飞回途中开启安全模式：R-18 作品的查看器与飞行元素当帧消失", async () => {
    const home = renderHome();
    await enter("作品2，画师");
    await waitFor(() => expect(viewer().dataset.flight).toBeUndefined(), LANDED);
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(flier()).not.toBeNull();
    home.safe(true);
    expect(queryViewer()).toBeNull();
    expect(flier()).toBeNull();
  });
});

describe("多页作品", () => {
  it.each([
    { id: "51", decoded: true, measured: false },
    { id: "52", decoded: false, measured: false },
    { id: "53", decoded: false, measured: true },
  ])(
    "第 2 页立即返回只用本页的图与位置（原图已读 $decoded，后页已量 $measured）",
    async ({ id, decoded, measured }) => {
      works = [work(id, { pages: pages(id, 2) })];
      renderHome();
      fireEvent.click(await screen.findByRole("button", { name: "2 页" }));
      // 量图失败时托盘按封面排，但查看器仍要等第二页自己的比例。
      await act(async () => loads[0].done(measured ? { width: 1000, height: 1400 } : null));
      await enter(`作品${id}，第 1 页`);
      if (decoded) {
        fireEvent.load(viewer().querySelector(".viewer-image")!);
        await waitFor(() => expect(flier()).toBeNull(), LANDED);
      }
      fireEvent.keyDown(viewer(), { key: "ArrowRight" });
      const second = tileOf(`作品${id}，第 2 页`);
      fireEvent.keyDown(viewer(), { key: "Escape" });
      expect(second.dataset.flying).toBe("");
      const image = flier()!.querySelector("img")!;
      expect(image.src).toBe(second.querySelector("img")!.src);
      if (!measured) {
        // 返回后才加载出横图，托盘里的格子仍按竖版封面排。
        Object.defineProperties(image, { naturalWidth: { value: 1600 }, naturalHeight: { value: 900 } });
        fireEvent.load(image);
      }
      expect(getComputedStyle(image).objectFit === "contain").toBe(!measured);
      expect(flier()!.style.transform === "none").toBe(!measured);
    },
  );

  it("一摞合着时翻到后面的页再关上：不飞回封面，淡出", async () => {
    document.documentElement.style.setProperty("--t", "20ms");
    renderHome();
    // 右键“打开”从第 1 页看，一摞不展开。
    fireEvent.contextMenu(await screen.findByRole("option", { name: /^作品5/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^打开/ }));
    await waitFor(() => expect(viewer().dataset.flight).toBeUndefined(), LANDED);
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品5，第 2 页");
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(flier()).toBeNull();
    expect(viewer().dataset.flight).toBe("fade-out");
    await waitFor(() => expect(queryViewer()).toBeNull());
  });

  it("长作品名省略时，作品内页码单独保留，翻页时一起更新", async () => {
    const title = "Mountain reflections and morning mist".repeat(3);
    works[2].title = title;
    works[2].pageCount = 1002;
    works[2].pages = [8, 9, 1001].map((p) => page("5", p));
    renderHome();
    fireEvent.contextMenu(await screen.findByRole("option", { name: new RegExp(title) }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^打开/ }));
    await waitFor(() => expect(viewer().dataset.flight).toBeUndefined(), LANDED);
    const expectPage = async (page: number) => {
      await measurePreviews();
      await waitFor(() => expect(viewerImage()?.getAttribute("src")).toContain(`5_p${page - 1}.png`));
      expect(viewer().querySelector(".viewer-title-tail")?.textContent).toBe(`第 ${page} 页`);
      expect(viewerTitle()).toBe(`${title}，第 ${page} 页`);
    };
    await expectPage(9);
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    await expectPage(10);
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    await expectPage(1002);
    fireEvent.keyDown(viewer(), { key: "ArrowLeft" });
    await expectPage(10);
  });

  it("末页加载失败时保留标题，窄处只显示完整数字，变宽后恢复", async () => {
    works[2].pageCount = 1002;
    works[2].pages[2] = page("5", 1001);
    renderHome();
    await enter("作品1，画师");
    for (let i = 0; i < 4; i++) fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    await measurePreviews();
    await waitFor(() => expect(viewerImage()?.getAttribute("src")).toContain("5_p1001.png"));
    fireEvent.error(viewerImage()!);
    expect(viewer().querySelector('[role="alert"]')).not.toBeNull();
    const title = viewer().querySelector<HTMLElement>(".viewer-title:not(.sr-only)")!;
    const tail = title.querySelector<HTMLElement>(".viewer-title-tail")!;
    expect(viewerTitle()).toBe("作品5，第 1002 页");
    const setWidth = (width: number) => {
      title.getBoundingClientRect = () => new DOMRect(0, 0, width, 20);
      resize(title);
    };
    tail.getBoundingClientRect = () => new DOMRect(0, 0, 64, 20);
    const digits = tail.querySelector(".viewer-page-number")!;
    digits.getBoundingClientRect = () => new DOMRect(0, 0, 31, 20);
    setWidth(59);
    expect(tail.dataset.compact).toBe("1002");
    setWidth(19);
    expect(tail.dataset.compact).toBe("");
    expect(viewerTitle()).toBe("作品5，第 1002 页");
    title.style.fontSize = "13px";
    setWidth(70);
    expect(tail.dataset.compact).toBeUndefined();
    expect(tail.hasAttribute("data-page-only")).toBe(true);
    setWidth(100);
    expect(tail.hasAttribute("data-page-only")).toBe(false);
  });

  it("托盘第 2 页打开、翻到第 3 页关上：飞回第 3 页，焦点落在它上面", async () => {
    renderHome();
    await openTrayOf5();
    rects.set(tileOf("作品5，第 3 页").dataset.wallItem!, new DOMRect(300, 400, 100, 75));
    await enter("作品5，第 2 页");
    await waitFor(() => expect(viewer().dataset.flight).toBeUndefined(), LANDED);
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品5，第 3 页");
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(tileOf("作品5，第 3 页").dataset.flying).toBe("");
    expect(flier()).not.toBeNull();
    await waitFor(() => expect(queryViewer()).toBeNull(), LANDED);
    await waitFor(() => expect(document.activeElement).toBe(card("作品5，第 3 页")));
  });
});

describe("搜索框直达的作品", () => {
  it("没有格子：淡入淡出；淡出途中开启安全模式，查看器当帧消失", async () => {
    document.documentElement.style.setProperty("--t", "2000ms");
    db.fake.on("subscription_work", () => ({ ...work("99"), explicit: true }));
    const home = renderHome();
    fireEvent.click(await screen.findByRole("button", { name: /^搜索/ }));
    const box = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.change(box, { target: { value: "https://www.pixiv.net/artworks/99" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(viewerTitle()).toBe("作品99"));
    expect(viewer().dataset.flight).toBe("fade-in");
    expect(flier()).toBeNull();
    fireEvent.keyDown(viewer(), { key: "Escape" });
    expect(viewer().dataset.flight).toBe("fade-out");
    home.safe(true);
    expect(queryViewer()).toBeNull();
    expect(flier()).toBeNull();
  });
});
