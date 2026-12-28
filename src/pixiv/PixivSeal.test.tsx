import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAFE_REFLOW, SEAL } from "../shell/sealfx";
import type { MasonryWallHandle } from "../wall/core";
import { loadImageSize } from "./imageSize";
import { forgetPageSizes } from "./pageSizes";
import { usePixivSeal } from "./usePixivSeal";
import { db, prepare, setup, work } from "./PixivCollect.fixtures";
import { PixivHome } from "./PixivHome";
import { SubscriptionsMain } from "./SubscriptionsMain";
import { account, status } from "../subscriptions/subscriptions.fixtures";

// 订阅墙上安全模式开关的封印与释放演出（#737）：R-18 作品仍是直接离开墙，只是配上图片页同一套演出。

vi.mock("./imageSize", () => ({ loadImageSize: vi.fn(async () => ({ width: 800, height: 600 })) }));

let book: HTMLButtonElement;
beforeEach(() => {
  prepare();
  forgetPageSizes();
  setup({ libraryId: "L", folderId: null });
  db.fake.on("subscription_browse", (args) =>
    args.feed.kind === "following"
      ? { works: [work("1"), work("2", { explicit: true })], next: null }
      : { works: [], next: null },
  );
  // jsdom 不排版：卡片按自己的内联位置给矩形，墙占满视口，封印书在左下角。
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("pw-card")) {
      const s = this.style;
      return new DOMRect(parseFloat(s.left), parseFloat(s.top), parseFloat(s.width), parseFloat(s.height));
    }
    if (this.classList.contains("seal-book")) return new DOMRect(8, 700, 40, 40);
    return new DOMRect(0, 0, 1000, 800);
  });
  book = document.createElement("button");
  book.className = "rail-btn seal-book";
  document.body.appendChild(book);
});
afterEach(() => {
  cleanup();
  book.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const ghosts = () => document.querySelectorAll(".fx-layer .fx-ghost");
const explicitCard = () => screen.queryByRole("option", { name: "作品2，画师" });

function withStack(explicit: boolean) {
  const pages = [work("3").pages[0], { ...work("4").pages[0], sourcePage: 1 }];
  db.fake.on("subscription_browse", {
    works: [work("2", { explicit: true }), work("3", { explicit, pages })],
    next: null,
  });
}

describe("订阅墙的封印与释放", () => {
  it.each([1, 2])("封印当帧移除成人托盘、第 %i 页选区与详情，保留模糊封面退场", async (page) => {
    withStack(true);
    const view = render(<PixivHome safe={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "2 页" }));
    fireEvent.click(await screen.findByRole("option", { name: `作品3，第 ${page} 页` }));
    fireEvent.keyDown(document.body, { key: "i" });
    const panel = screen.getByRole("complementary", { name: "详情" });
    expect(within(panel).getByRole("heading", { name: "作品3" })).toBeTruthy();
    expect(document.querySelector("[data-wall-tray]")).toBeTruthy();
    vi.useFakeTimers();
    view.rerender(<PixivHome safe />);
    expect(document.querySelector("[data-wall-tray]")).toBeNull();
    expect(document.querySelector(".is-tray-page")).toBeNull();
    expect(document.querySelector('.pw-card[aria-selected="true"]')).toBeNull();
    expect(within(panel).queryByRole("heading", { name: "作品3" })).toBeNull();
    expect(ghosts()).toHaveLength(2);
    expect(document.querySelectorAll(".pw-card[data-explicit].is-arriving")).toHaveLength(2);
    expect(ghosts()[0].parentElement?.style.filter).toBe("blur(14px)");
    view.rerender(<PixivHome safe={false} />);
    expect(document.querySelector("[data-wall-tray]")).toBeNull();
    expect(document.querySelector('.pw-card[aria-selected="true"]')).toBeNull();
  });

  it("安全模式打断成人托盘的测量，起飞前返回的尺寸不能打开托盘", async () => {
    withStack(true);
    let finish!: () => void;
    vi.mocked(loadImageSize).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ width: 800, height: 600 });
        }),
    );
    const view = render(<PixivHome safe={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "2 页" }));
    vi.useFakeTimers();
    view.rerender(<PixivHome safe />);
    await act(async () => finish());
    expect(ghosts()).toHaveLength(2);
    expect(document.querySelector("[data-wall-tray]")).toBeNull();
    view.rerender(<PixivHome safe={false} />);
    expect(document.querySelector("[data-wall-tray]")).toBeNull();
  });

  it("同屏成人封面退场时，普通图集托盘和选中的页保留", async () => {
    withStack(false);
    const view = render(<PixivHome safe={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "2 页" }));
    const page = await screen.findByRole("option", { name: "作品3，第 2 页" });
    fireEvent.click(page);
    vi.useFakeTimers();
    view.rerender(<PixivHome safe />);
    expect(ghosts()).toHaveLength(1);
    expect(document.querySelector("[data-wall-tray]")).toBeTruthy();
    expect(page.getAttribute("aria-selected")).toBe("true");
    await act(async () => vi.advanceTimersByTime(SEAL.flyAt + 20));
    expect(screen.getByRole("option", { name: "作品3，第 2 页", selected: true })).toBeTruthy();
  });

  it("打开安全模式时，已经隐藏但还在退场的封面不再重试", async () => {
    const view = render(<PixivHome safe={false} />);
    const card = await screen.findByRole("option", { name: "作品2，画师" });
    const image = card.querySelector("img")!;
    vi.useFakeTimers();
    fireEvent.error(image);
    act(() => vi.advanceTimersByTime(999));
    view.rerender(<PixivHome safe />);
    expect(card.classList.contains("is-arriving")).toBe(true);
    fireEvent(window, new Event("online"));
    act(() => vi.advanceTimersByTime(1));
    expect(card.querySelector("img")).toBe(image);
  });

  it("打开安全模式：R-18 卡片模糊着飞进封印书，起飞时离开墙", async () => {
    const view = render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品2，画师" });
    vi.useFakeTimers();
    view.rerender(<PixivHome safe />);
    // 还在墙上，影子已经盖上去。
    expect(explicitCard()).not.toBeNull();
    expect(ghosts().length).toBe(1);
    await act(async () => vi.advanceTimersByTime(SEAL.flyAt + 20));
    expect(explicitCard()).toBeNull();
    expect(screen.getByRole("option", { name: "作品1，画师" })).toBeTruthy();
  });

  it("关上安全模式：作品回到墙上，先藏着，从封印书飞回原位", async () => {
    const view = render(<PixivHome safe />);
    await screen.findByRole("option", { name: "作品1，画师" });
    expect(explicitCard()).toBeNull();
    view.rerender(<PixivHome safe={false} />);
    const card = explicitCard();
    expect(card).not.toBeNull();
    expect(card?.classList.contains("is-arriving")).toBe(true);
    expect(ghosts().length).toBe(1);
  });

  it("换到别的去处后，藏着的新作墙不演：R-18 预览不会画到当前去处上面", async () => {
    const view = render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品2，画师" });
    fireEvent.click(within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: "榜单" }));
    view.rerender(<PixivHome safe />);
    expect(ghosts().length).toBe(0);
    view.rerender(<PixivHome safe={false} />);
    expect(ghosts().length).toBe(0);
  });

  it("没有封印书时（单独渲染、减弱动效）直接藏起，不演", async () => {
    book.remove();
    const view = render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品2，画师" });
    view.rerender(<PixivHome safe />);
    expect(explicitCard()).toBeNull();
    expect(ghosts().length).toBe(0);
  });

  // 登录后墙按账号读作品流（BrowseOwner），开关安全模式不能换掉整面墙，不然演出没有卡片可演。
  describe("登录后的订阅页", () => {
    const main = (safe: boolean) => (
      <SubscriptionsMain
        status={status({ login: { state: "loggedIn", account } })}
        safe={safe}
        onStatus={() => {}}
        onOpenSettings={() => {}}
      />
    );

    it("打开安全模式：还是同一面墙，R-18 卡片飞进封印书", async () => {
      const view = render(main(false));
      await screen.findByRole("option", { name: "作品2，画师" });
      const before = screen.getByRole("option", { name: "作品1，画师" });
      view.rerender(main(true));
      expect(ghosts().length).toBe(1);
      expect(screen.getByRole("option", { name: "作品1，画师" })).toBe(before);
    });

    it("关上安全模式：R-18 卡片从封印书飞回原位，其余卡片不重挂", async () => {
      const view = render(main(true));
      await screen.findByRole("option", { name: "作品1，画师" });
      const before = screen.getByRole("option", { name: "作品1，画师" });
      view.rerender(main(false));
      expect(explicitCard()?.classList.contains("is-arriving")).toBe(true);
      expect(ghosts().length).toBe(1);
      expect(screen.getByRole("option", { name: "作品1，画师" })).toBe(before);
    });
  });

  describe("其余卡片滑到新位置", () => {
    const setupHook = (safe: boolean) => {
      const scroller = document.createElement("div");
      const card = document.createElement("div");
      card.className = "pw-card";
      card.dataset.work = "2";
      card.dataset.explicit = "";
      card.style.cssText = "left: 0px; top: 0px; width: 100px; height: 100px";
      card.appendChild(Object.assign(document.createElement("img"), { src: "x.jpg" }));
      scroller.appendChild(card);
      const calls: string[] = [];
      const wall = {
        scheduleReflow: (timing: unknown) => calls.push(timing === null ? "cancel" : JSON.stringify(timing)),
        prepareReflow: () => calls.push("prepare"),
      } as unknown as MasonryWallHandle;
      function Probe({ safe }: { safe: boolean }) {
        const seal = usePixivSeal({
          safe,
          active: true,
          scroller: () => scroller,
          wall: () => wall,
          viewerOpen: () => false,
        });
        calls.push(`hide=${seal.hideExplicit}`);
        return <div ref={seal.fxHost} />;
      }
      const view = render(<Probe safe={safe} />);
      const hook = { rerender: ({ safe }: { safe: boolean }) => view.rerender(<Probe safe={safe} />) };
      calls.length = 0;
      return { hook, calls };
    };

    it("打开安全模式：起飞离开墙的那一刻按封印的曲线重排", async () => {
      const { hook, calls } = setupHook(false);
      vi.useFakeTimers();
      hook.rerender({ safe: true });
      expect(calls).toContain(JSON.stringify(SAFE_REFLOW.seal));
      expect(calls).not.toContain("prepare");
      await act(async () => vi.advanceTimersByTime(SEAL.flyAt + 20));
      const at = calls.indexOf("prepare");
      expect(at).toBeGreaterThan(-1);
      expect(calls.slice(at)).toContain("hide=true");
    });

    it("关上安全模式：作品回到墙上之前量好位置，按释放的曲线重排", () => {
      const { hook, calls } = setupHook(true);
      hook.rerender({ safe: false });
      const at = calls.indexOf("prepare");
      expect(calls.indexOf(JSON.stringify(SAFE_REFLOW.release))).toBeLessThan(at);
      expect(calls.indexOf("hide=false")).toBeGreaterThan(at);
    });
  });
});
