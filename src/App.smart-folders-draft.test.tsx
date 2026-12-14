// 存为智能文件夹的名字框和新行在同一层：缩进、折痕都跟下一层一样（#1184）。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { lastQuery } from "./App.folder-directory.fixtures";
import { boxConditions, openL1, smartApp, smartRow, type } from "./App.smart-folders.fixtures";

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

/** 名字框所在那一层列表的层级（`--depth`）。 */
const depthOf = (el: HTMLElement) => (el.closest("ul") as HTMLElement | null)?.style.getPropertyValue("--depth");

async function saveInside(name: string, id: string) {
  const fake = smartApp();
  render(<App />);
  await openL1();
  fireEvent.click(await smartRow(name));
  await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id }));
  await type("手");
  await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
  fireEvent.click(await screen.findByRole("button", { name: "存为智能文件夹" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
  return screen.findByRole("textbox", { name: "智能文件夹名称" });
}

it("在有下级的智能文件夹里存：名字框排在下级那一层的最后", async () => {
  const field = await saveInside("横图", "SF1");
  expect(field.closest("ul")).toBe((await smartRow("竖版")).closest("ul"));
  expect(depthOf(field)).toBe("1");
});

it("在没有下级的智能文件夹里存：名字框在它下面新开的一层", async () => {
  const field = await saveInside("坏引用", "SF2");
  expect(field.closest("ul")?.closest("li")?.getAttribute("aria-label")).toBe("坏引用");
  expect(depthOf(field)).toBe("1");
});
