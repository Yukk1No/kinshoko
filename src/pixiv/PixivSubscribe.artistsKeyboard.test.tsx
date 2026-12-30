import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { place, renderHome, setExtraDirectoryArtists } from "./PixivSubscribe.fixtures";

// 画师名录的键盘锚点：已渲染卡片间移动，以及虚拟滚动卸载首卡后的恢复。

const followedRow = (userId: string, name: string) => ({
  userId,
  name,
  avatar: null,
  follow: "public" as const,
  followSeenAt: Date.now(),
  subscription: null,
  received: 0,
  lastReceivedAt: null,
  previewWorks: [],
});

async function artistCards() {
  fireEvent.click(place("画师"));
  return screen.findByRole("listbox", { name: "画师" });
}

describe("统一画师目录的键盘锚点", () => {
  it("方向键在已渲染的卡片间直接移动焦点", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    renderHome();
    const cards = await artistCards();
    const items = [...cards.querySelectorAll<HTMLElement>("[data-user-id]")];
    items[0].focus();
    expect(fireEvent.keyDown(items[0], { key: "Enter", isComposing: true })).toBe(true);
    fireEvent.keyDown(items[0], { key: "ArrowRight", isComposing: true });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(items[1]);
  });

  it("首卡滚出后焦点留在名录时按上键，会滚回并恢复首卡聚焦", async () => {
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 120 });
    setExtraDirectoryArtists(
      Array.from({ length: 80 }, (_, index) => followedRow(String(100 + index), `A${String(index).padStart(2, "0")}`)),
    );
    renderHome();
    const cards = await artistCards();
    const initialFirst = await waitFor(() => {
      const card = cards.querySelector<HTMLElement>("[data-user-id]");
      expect(card).toBeTruthy();
      return card!;
    });
    const firstId = initialFirst.dataset.userId!;
    const first = () => cards.querySelector<HTMLElement>(`[data-user-id="${firstId}"]`);
    initialFirst.focus();
    expect(document.activeElement).toBe(initialFirst);
    // 还在挂载状态的首卡按上键是边界 no-op，焦点不丢。
    fireEvent.keyDown(initialFirst, { key: "ArrowUp" });
    expect(document.activeElement).toBe(initialFirst);
    act(() => {
      cards.scrollTop = 2400;
      fireEvent.scroll(cards);
    });
    await waitFor(() => expect(first()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(cards));
    fireEvent.keyDown(cards, { key: "ArrowUp" });
    expect(cards.scrollTop).toBeLessThan(2400);
    act(() => fireEvent.scroll(cards));
    await waitFor(() => expect(first()).toBeTruthy());
    await waitFor(() => expect(document.activeElement).toBe(first()));
  });
});
