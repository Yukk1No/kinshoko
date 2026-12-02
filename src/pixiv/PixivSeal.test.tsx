import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEAL } from "../shell/sealfx";
import { db, prepare, setup, work } from "./PixivCollect.fixtures";
import { PixivHome } from "./PixivHome";

// 订阅墙上安全模式开关的封印与释放演出（#737）：R-18 作品仍是直接离开墙，只是配上图片页同一套演出。

let book: HTMLButtonElement;
beforeEach(() => {
  prepare();
  setup({ libraryId: "L", folderId: null });
  db.fake.on("subscription_browse", (args: { feed?: unknown }) =>
    (args.feed as { kind: string }).kind === "following"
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

describe("订阅墙的封印与释放", () => {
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
});
