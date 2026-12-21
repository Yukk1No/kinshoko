// 智能文件夹的开关（docs/design/smart-folders.md 第 9 节）关上时：界面回到没有智能文件夹的样子，
// 也不读智能文件夹、不转换 Eagle 智能文件夹（按假后端记下的调用核对）。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { backend } from "./App.folder-directory.fixtures";
import { openL1, type } from "./App.smart-folders.fixtures";
import { SMART_FOLDERS_VISIBLE } from "./state/smartFolders";

vi.mock("./state/smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./state/smartFolders")>()),
  SMART_FOLDERS_VISIBLE: false,
}));

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("开关关着：不读智能文件夹，侧栏、图库菜单与查找框都和以前一样", async () => {
  expect(SMART_FOLDERS_VISIBLE).toBe(false);
  const fake = backend();
  render(<App />);
  await openL1();
  await screen.findAllByRole("navigation", { name: "甲库的目录" });
  expect(document.querySelector("button[data-smart]")).toBeNull();

  fireEvent.click(screen.getAllByRole("button", { name: "甲库 的操作" })[0] as HTMLElement);
  await screen.findByRole("menuitem", { name: "新建文件夹" });
  expect(screen.queryByRole("menuitem", { name: /智能文件夹/ })).toBeNull();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

  await type("手");
  await waitFor(() => expect(screen.getByRole("status", { name: "查找结果" })).toBeTruthy());
  expect(screen.queryByRole("button", { name: "存为智能文件夹" })).toBeNull();
  expect(document.querySelector(".result-count-wrap")).toBeNull();

  expect(fake.calls("smart_folders")).toEqual([]);
  expect(fake.calls("smart_folder_counts")).toEqual([]);
  expect(fake.calls("smart_folder_common_tags")).toEqual([]);
  // 开关关着时不转换 Eagle 智能文件夹，也没有条件不全的提示（第 7、9 节）。
  expect(fake.calls("convert_eagle_smart_folders")).toEqual([]);
  expect(screen.queryByText(/从 Eagle 迁入的智能文件夹条件不全/)).toBeNull();
});
