import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { place, renderHome } from "./PixivSubscribe.fixtures";

const plates = () => document.querySelectorAll<HTMLElement>(".pw-flight-plate");
const capsule = () => screen.queryByRole("group", { name: "搜索“风景”" });
const landed = () => waitFor(() => expect(plates()).toHaveLength(0), { timeout: 3000 });

/** jsdom 不排版：给搜索框、结果条与 Dock 上的搜索各一个框。 */
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.closest(".pw-dock-search")) return new DOMRect(240, 740, 520, 56);
    if (this.closest(".pw-result-capsule")) return new DOMRect(16, 8, 180, 40);
    if (this.closest(".pw-dock")) return new DOMRect(600, 740, 40, 40);
    return new DOMRect(0, 0, 1000, 800);
  });
});
afterEach(() => vi.restoreAllMocks());

async function search(word: string) {
  fireEvent.click(place("搜索.*"));
  const input = await screen.findByRole("searchbox");
  fireEvent.change(input, { target: { value: word } });
  fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
}

it("按回车后，搜索框带着词飞到左上角收成结果条，焦点跟过去", async () => {
  renderHome();
  await search("风景");
  expect(plates()).toHaveLength(1);
  expect(plates()[0].style.width).toBe("520px");
  expect(plates()[0].querySelector(".pw-flight-name")!.textContent).toBe("风景");
  expect(document.activeElement).toBe(capsule());
  await landed();
  expect(capsule()!.dataset.flying).toBeUndefined();
});

it("关掉结果时结果条缩回 Dock 上的搜索；飞到一半就关，也从当时的位置走", async () => {
  renderHome();
  await search("风景");
  await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
  fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
  expect(capsule()).toBeNull();
  expect(plates()).toHaveLength(1);
  await landed();
});

it("直接去别处时不飞", async () => {
  renderHome();
  await search("风景");
  await landed();
  fireEvent.click(place("榜单"));
  expect(capsule()).toBeNull();
  expect(plates()).toHaveLength(0);
});

it("还在飞就直接去了别处，飞着的当场收掉", async () => {
  renderHome();
  await search("风景");
  expect(plates()).toHaveLength(1);
  fireEvent.click(place("榜单"));
  expect(capsule()).toBeNull();
  expect(plates()).toHaveLength(0);
});
