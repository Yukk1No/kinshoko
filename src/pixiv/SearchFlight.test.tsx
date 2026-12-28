import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setMedia } from "../test/platform";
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
afterEach(() => {
  vi.restoreAllMocks();
  setMedia("(prefers-reduced-motion: reduce)", false);
});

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

it("搜索词只定位一次，飞行中保留同一个文字节点", async () => {
  renderHome();
  const walk = vi.spyOn(document, "createTreeWalker");
  const clone = vi.spyOn(HTMLElement.prototype, "cloneNode");
  await search("风景");
  const result = document.querySelector(".pw-result-capsule .pw-top-text")!;
  const name = plates()[0].querySelector(".pw-flight-name")!;
  const word = name.firstChild;
  const plate = plates()[0];
  const size = [plate.style.width, plate.style.height];
  expect(plate.childNodes).toHaveLength(1);
  await landed();
  expect(walk.mock.calls.filter(([root]) => root === result)).toHaveLength(1);
  expect(name.firstChild).toBe(word);
  expect([plate.style.width, plate.style.height]).toEqual(size);
  expect(
    clone.mock.calls.some(
      ([deep], i) => deep && (clone.mock.instances[i] as HTMLElement).matches(".pw-dock-search, .pw-result-capsule"),
    ),
  ).toBe(false);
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

it("缩窗后量不到飞行中的纸片和结果条，关闭时直接落位并清除隐藏标记", async () => {
  renderHome();
  await search("风景");
  const result = capsule()!;
  expect(result.dataset.flying).toBeDefined();
  for (const el of [plates()[0], result]) el.getBoundingClientRect = () => new DOMRect();
  fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
  expect(place("搜索.*")).toBeTruthy();
  expect(plates()).toHaveLength(0);
  expect(result.dataset.flying).toBeUndefined();
});

it.each(["榜单", "Ctrl+F"])("关掉结果飞回途中按 %s，立即收掉纸片", async (action) => {
  renderHome();
  await search("风景");
  const result = capsule()!;
  fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
  expect(plates()).toHaveLength(1);
  if (action === "榜单") fireEvent.click(place("榜单"));
  else fireEvent.keyDown(window, { key: "f", ctrlKey: true });
  expect(plates()).toHaveLength(0);
  expect(result.dataset.flying).toBeUndefined();
  expect(document.querySelector("[data-flying]")).toBeNull();
});

it("重新编辑后同词再查，从搜索框重新起飞", async () => {
  renderHome();
  await search("风景");
  fireEvent.keyDown(window, { key: "f", ctrlKey: true });
  expect(plates()).toHaveLength(0);
  expect(capsule()!.dataset.flying).toBeUndefined();
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter", code: "Enter" });
  expect(plates()).toHaveLength(1);
  expect(plates()[0].style.width).toBe("520px");
});

it("减弱动效时搜索和关闭都不飞", async () => {
  setMedia("(prefers-reduced-motion: reduce)", true);
  renderHome();
  const layer = document.querySelector<HTMLElement>(".pw-flight.is-over-dock")!;
  await search("风景");
  expect(plates()).toHaveLength(0);
  expect(capsule()!.dataset.flying).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
  expect(plates()).toHaveLength(0);
  expect(vi.mocked(layer.getBoundingClientRect).mock.instances).not.toContain(layer);
});
