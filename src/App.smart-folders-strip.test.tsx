// 查找框里看得到智能文件夹（Item #176 P0-2、P1-1）：打开它时查找框前面是只读的条件条，
// 有能存的条件时张数前常驻一个 FolderSearch 小图标。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { lastQuery } from "./App.folder-directory.fixtures";
import {
  boxConditions,
  chips,
  dialogParts,
  editDialog,
  openL1,
  smartApp,
  smartFolder,
  smartRow,
  textQuery,
  type,
} from "./App.smart-folders.fixtures";
import { tipText } from "./test/tip";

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
  vi.unstubAllGlobals();
});

const strip = () => document.querySelector<HTMLElement>(".topbar .search-lead");
/** 横图：要“横”、不要“草稿”。 */
const wide = smartFolder("SF1", "横图", null, 0, {
  conditions: [...textQuery("横").conditions, { ...textQuery("草稿").conditions[0]!, negate: true }],
  exact: false,
});

describe("打开智能文件夹时的条件条", () => {
  it("查找框前面是只读的条件条：放大镜图标加浅色条件块，查找框照旧空着、能接着输入", async () => {
    const fake = smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1" }));
    const lead = await waitFor(() => strip() as HTMLElement);
    expect(lead.getAttribute("aria-label")).toBe("编辑横图的条件 整个图库");
    expect(lead.hasAttribute("data-invalid")).toBe(false);
    expect(lead.querySelector(".kubai-icon-folder-search")).toBeTruthy();
    await waitFor(() =>
      expect([...lead.querySelectorAll(".smart-folder-query > *")].map((c) => c.textContent)).toEqual([
        "“横”",
        "不要“草稿”",
      ]),
    );
    // 不是查找条件：不算进查找框的条件，没有“去掉”“排除”。
    expect(chips()).toEqual([]);
    expect(lead.querySelector(".is-condition, button button")).toBeNull();
    // 查找框还能加条件；空着按退格不动条件条。
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "查找参考图" }), { key: "Backspace" });
    await waitFor(() => expect(boxConditions(fake)).toEqual([]));
    expect(strip()).toBe(lead);
  });

  it("范围不可用时用警告图标替换放大镜，仍能点开编辑", async () => {
    smartApp({ folders: [{ ...wide, scope: { kind: "folder", id: "gone" }, scopeBase: { kind: "unavailable" } }] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    const lead = await screen.findByRole("button", { name: "编辑横图的条件 范围不可用" });
    expect(lead.getAttribute("data-invalid")).toBe("");
    expect(lead.querySelector(".k-warn-icon")?.getAttribute("width")).toBe("14");
    expect(lead.querySelector(".kubai-icon-folder-search")).toBeNull();
    fireEvent.click(lead);
    await editDialog();
  });

  it("悬停看完整条件，每个条件一行", async () => {
    smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    const lead = await waitFor(() => strip() as HTMLElement);
    await waitFor(async () => expect(await tipText(lead)).toBe("整个图库“横”不要“草稿”"));
  });

  it("点条件条打开编辑条件的对话框，查找框不动", async () => {
    const fake = smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    fireEvent.click(await waitFor(() => strip() as HTMLElement));
    const dialog = await editDialog();
    await waitFor(() => expect(dialogParts(dialog).chips()).toEqual(["“横”", "不要“草稿”"]));
    expect(boxConditions(fake)).toEqual([]);
    expect(strip()).toBeTruthy();
  });

  it("不在智能文件夹里时没有条件条", async () => {
    smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    await smartRow("横图");
    expect(strip()).toBeNull();
  });
});

describe("张数前的小图标", () => {
  it("有能存的条件时常驻在张数菜单的按钮里，张数仍是状态播报", async () => {
    smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    expect(screen.queryByRole("button", { name: "存为智能文件夹" })).toBeNull();
    await type("手");
    const menu = await screen.findByRole("button", { name: "存为智能文件夹" });
    const icon = menu.querySelector(".kubai-icon-folder-search");
    expect(icon?.getAttribute("width")).toBe("12");
    expect(within(menu.parentElement as HTMLElement).getByRole("status")).toBeTruthy();
  });

  it("回收站里不能存：只有张数，没有图标", async () => {
    smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    fireEvent.click(await screen.findByRole("button", { name: /^回收站/ }));
    await type("手");
    await screen.findByRole("status", { name: "查找结果" });
    expect(document.querySelector(".topbar .search-extras .kubai-icon-folder-search")).toBeNull();
  });
});
