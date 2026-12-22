import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { backend, clean, library, sent } from "./App.fixtures";
import { book, cardOf, changed } from "./App.safe-mode.fixtures";
import { pageSwapMs } from "./shell/usePageSwap";
import { status } from "./subscriptions/subscriptions.fixtures";
import "./test/subscriptionsPage";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty("--t-fast");
  document.documentElement.style.removeProperty("--t-slow");
});

it.each([
  { action: "封印", safe: false, slow: "260ms", fast: "120ms" },
  { action: "释放", safe: true, slow: "260ms", fast: "120ms" },
  { action: "释放", safe: true, slow: ".26s", fast: ".12s" },
  { action: "释放后在主体淡出与 Dock 到位之间重新封印", safe: true, slow: "260ms", fast: "120ms", gap: true },
])("「$action」切到订阅，图库开始让位就撤走影子（$slow）", async ({ safe, slow, fast, gap }) => {
  document.documentElement.style.setProperty("--t-slow", slow);
  document.documentElement.style.setProperty("--t-fast", fast);
  // jsdom 不排版。即使最后一次量到的卡片仍有尺寸，隐藏的图库也不能再演。
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 120, 120));
  backend(library, clean, { subscription_status: () => status(), subscriptions: [] }, safe);
  render(<App />);
  const toggle = await book();
  const subscriptions = await screen.findByRole("button", { name: "订阅" });
  await waitFor(() => expect(cardOf(safe ? "a" : "x")?.dataset.veiled).toBe("false"));
  const gallery = cardOf("a")!.closest<HTMLElement>(".app-workspace")!;
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"],
  });
  fireEvent.click(toggle);
  await changed(!safe);
  await act(async () => vi.advanceTimersByTimeAsync(0));
  const image = document.querySelector(".fx-ghost img")!;
  expect(image).toBeTruthy();

  if (gap) await act(async () => vi.advanceTimersByTimeAsync(520));
  expect(image.isConnected).toBe(true);
  fireEvent.click(subscriptions);
  expect(gallery.hidden).toBe(false);
  expect(gallery.dataset.swapUnder).toBe("leave");
  expect(cardOf("a")!.getBoundingClientRect().width).toBeGreaterThan(0);
  expect(image.isConnected).toBe(false);
  expect(document.querySelector(".fx-ghost")).toBeNull();
  if (gap) {
    expect(cardOf("x")?.dataset.veiled).toBe("false");
    expect(cardOf("x")?.classList.contains("is-arriving")).toBe(false);
  }

  const duration = Math.ceil(pageSwapMs());
  // 复演 520ms 离页、809ms 重新开书，此时主体已淡出，Dock 尚未到位。
  const elapsed = gap ? 289 : duration;
  await act(async () => vi.advanceTimersByTimeAsync(elapsed));
  expect(gallery.hidden).toBe(!gap);
  expect(document.querySelector(".fx-ghost")).toBeNull();
  fireEvent.keyDown(window, { key: "S", ctrlKey: true, shiftKey: true });
  if (gap) expect(cardOf("x") === null || cardOf("x")?.dataset.veiled === "true").toBe(true);
  await changed(safe);
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(document.querySelector(".fx-ghost")).toBeNull();
  if (gap) await act(async () => vi.advanceTimersByTimeAsync(duration - elapsed));
  expect(gallery.hidden).toBe(true);
  expect(image.isConnected).toBe(false);
  expect(document.querySelector(".fx-ghost")).toBeNull();
  expect(sent("set_safe_mode")).toEqual([{ on: !safe }, { on: safe }]);
});
