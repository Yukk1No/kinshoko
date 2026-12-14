// 存好的智能文件夹在侧栏里滚到看得见（#1210）：它所在的分支刚展开时高度从 0 长开，长完要再滚一次。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { lastQuery } from "./App.folder-directory.fixtures";
import {
  boxConditions,
  openL1,
  smartApp,
  smartFolder,
  smartFolders,
  smartRow,
  textQuery,
  type,
} from "./App.smart-folders.fixtures";

vi.mock("./state/smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./state/smartFolders")>()),
  SMART_FOLDERS_VISIBLE: true,
}));

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** 一次 `height` 过渡结束，和浏览器里分支长开时一样往上冒。 */
function grown(target: Element) {
  const event = new Event("transitionend", { bubbles: true });
  Object.defineProperty(event, "propertyName", { value: "height" });
  act(() => {
    target.dispatchEvent(event);
  });
}

it("存进没有下级的智能文件夹：新分支长开后再滚一次，新的一行不停在可见区外", async () => {
  const fake = smartApp();
  const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
  render(<App />);
  await openL1();
  fireEvent.click(await smartRow("坏引用"));
  await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF2" }));
  await type("手");
  await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
  fireEvent.click(await screen.findByRole("button", { name: "存为智能文件夹" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
  const field = await screen.findByRole("textbox", { name: "智能文件夹名称" });
  fake.setFolders([...smartFolders, smartFolder("SF9", "坏引用里的手", "SF2", 0, textQuery("手"))]);
  fireEvent.change(field, { target: { value: "坏引用里的手" } });
  fireEvent.keyDown(field, { key: "Enter" });

  const row = await smartRow("坏引用里的手");
  await waitFor(() => expect(row.getAttribute("aria-current")).toBe("page"));
  const timesScrolled = () => scrolled.mock.contexts.filter((context) => context === row).length;
  await waitFor(() => expect(timesScrolled()).toBe(1));
  // 新分支是一层新的列表，从高度 0 长开。
  const branch = row.closest("ul") as HTMLElement;
  expect(branch.closest("li")?.getAttribute("aria-label")).toBe("坏引用");
  grown(branch);
  expect(timesScrolled()).toBe(2);
  // 不包着这一行的元素（顶栏）的过渡不算。
  grown(document.querySelector(".topbar") as HTMLElement);
  expect(timesScrolled()).toBe(2);
});
