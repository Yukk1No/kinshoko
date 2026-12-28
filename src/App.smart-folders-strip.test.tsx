// 查找框里看得到智能文件夹（Item #176、#344）：打开它时查找框最前面是写着名字、范围与条件的纸签，点开是一张卡片；
// 普通文件夹在同一处平放名字。有能存的条件时张数前常驻一个 FolderSearch 小图标。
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
  smartNav,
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
  vi.unstubAllGlobals();
});

const strip = () => document.querySelector<HTMLElement>(".topbar .search-lead");
/** 横图：要“横”、不要“草稿”。 */
const wide = smartFolder("SF1", "横图", null, 0, {
  conditions: [...textQuery("横").conditions, { ...textQuery("草稿").conditions[0]!, negate: true }],
  exact: false,
});

/** 点开纸签的卡片。 */
const openCard = async () => {
  fireEvent.click(await waitFor(() => strip() as HTMLElement));
  return screen.findByRole("dialog", { name: "横图" });
};
const conditionsIn = (root: HTMLElement) =>
  [...root.querySelectorAll(".smart-folder-query > *")].map((c) => c.textContent);
const field = () => screen.getByRole("combobox", { name: "查找参考图" });

describe("打开智能文件夹时查找框最前面的纸签", () => {
  it("写着名字、收图范围与存好的条件；查找框照旧空着、能接着输入", async () => {
    const fake = smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1" }));
    const lead = await screen.findByRole("button", { name: "横图 整个图库" });
    expect(lead).toBe(strip());
    expect(lead.dataset.stateTone).toBeUndefined();
    expect(lead.querySelector(".kubai-icon-folder-search")).toBeTruthy();
    await waitFor(() => expect(conditionsIn(lead)).toEqual(["“横”", "不要“草稿”"]));
    // 排在放大镜前面，不算进查找框的条件，没有“去掉”“排除”。
    expect(lead.compareDocumentPosition(document.querySelector(".topbar .search-icon")!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(chips()).toEqual([]);
    expect(lead.querySelector(".is-condition, button")).toBeNull();
    // 查找框还能加条件；空着按退格不动纸签。
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.keyDown(field(), { key: "Backspace" });
    await waitFor(() => expect(boxConditions(fake)).toEqual([]));
    expect(strip()).toBe(lead);
  });

  it("点纸签先开卡片：几张、收图范围、全部条件；再点“编辑条件…”才打开对话框", async () => {
    const fake = smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    const card = await openCard();
    expect(screen.queryByRole("dialog", { name: "编辑条件" })).toBeNull();
    await waitFor(() => expect(card.querySelector(".search-lead-card-count")?.textContent).toBe("3 张"));
    expect(within(card).getByText("收图范围")).toBeTruthy();
    expect(within(card).getByText("整个图库")).toBeTruthy();
    await waitFor(() => expect(conditionsIn(card)).toEqual(["“横”", "不要“草稿”"]));
    fireEvent.click(within(card).getByRole("button", { name: "编辑条件…" }));
    const dialog = await editDialog();
    await waitFor(() => expect(dialogParts(dialog).chips()).toEqual(["“横”", "不要“草稿”"]));
    expect(boxConditions(fake)).toEqual([]);
    expect(strip()).toBeTruthy();
  });

  it("× 只清这次的查找，智能文件夹与它存着的条件不动", async () => {
    const fake = smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    const lead = await waitFor(() => strip() as HTMLElement);
    expect(screen.queryByRole("button", { name: "清除条件" })).toBeNull();
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "清除条件" }));
    await waitFor(() => expect(boxConditions(fake)).toEqual([]));
    expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1" });
    expect(fake.calls("edit_smart_folder")).toEqual([]);
    expect(strip()).toBe(lead);
    expect(conditionsIn(lead)).toEqual(["“横”", "不要“草稿”"]);
    // 按钮随条件一起消失，焦点回到输入框。
    expect(screen.queryByRole("button", { name: "清除条件" })).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it("普通文件夹在同一处平放名字，点不开；全部图片里什么都不写", async () => {
    smartApp({ folders: [wide] });
    render(<App />);
    await openL1();
    await smartRow("横图");
    expect(strip()).toBeNull();
    fireEvent.click(within(await smartNav()).getByRole("button", { name: "人物（1 张）" }));
    const place = await waitFor(() => {
      const lead = strip();
      expect(lead).toBeTruthy();
      return lead!;
    });
    expect(place.textContent).toBe("人物");
    expect(place.classList.contains("is-place")).toBe(true);
    expect(place.closest("button")).toBeNull();
    expect(place.querySelector("button, .k-chevron")).toBeNull();
    // 换到智能文件夹，同一处换成能点的纸签。
    fireEvent.click(await smartRow("横图"));
    const lead = await screen.findByRole("button", { name: "横图 整个图库" });
    expect(lead.classList.contains("is-place")).toBe(false);
  });
});

describe("收图范围不可用", () => {
  const lost = { ...wide, scope: { kind: "folder" as const, id: "gone" }, scopeBase: { kind: "unavailable" as const } };
  /** 改范围写成功后，后端给出的是整个图库。 */
  const lostApp = (options: Parameters<typeof smartApp>[0] = {}) => {
    const fake = smartApp({ folders: [lost], ...options });
    fake.on("set_smart_folder_scope", () => {
      fake.setFolders([{ ...wide, editToken: "SF1-2" }]);
      return "changed";
    });
    return fake;
  };
  const written = { libraryId: "L1", folderId: "SF1", expectedToken: "SF1", scope: { kind: "library" } };

  it("提醒写在纸签上，卡片里一步改用整个图库", async () => {
    const fake = lostApp();
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    const lead = await screen.findByRole("button", { name: "横图 范围不可用" });
    expect(lead.dataset.stateTone).toBe("invalid");
    expect(lead.querySelector(".k-warn-icon")).toBeTruthy();
    expect(lead.querySelector(".kubai-icon-folder-search")).toBeNull();
    expect(conditionsIn(lead)).toEqual([]);
    const card = await openCard();
    expect(within(card).getByText("原文件夹已删除")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "改用整个图库" }));
    // 只改范围：名称、位置与条件不写，也不打开编辑对话框。
    await waitFor(() => expect(fake.calls("set_smart_folder_scope").map((call) => call.args)).toEqual([written]));
    await screen.findByRole("button", { name: "横图 整个图库" });
    expect(fake.calls("edit_smart_folder")).toEqual([]);
    expect(screen.queryByRole("dialog", { name: "编辑条件" })).toBeNull();
  });

  it("空墙写明原因，给“更改范围”与“改用整个图库”", async () => {
    const fake = lostApp({ cards: [] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    await screen.findByText("原文件夹已删除");
    fireEvent.click(screen.getByRole("button", { name: "更改范围" }));
    fireEvent.click(within(await editDialog()).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "编辑条件" })).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "改用整个图库" }));
    await waitFor(() => expect(fake.calls("set_smart_folder_scope").map((call) => call.args)).toEqual([written]));
  });

  it("没改成时写明原因，还能再点一次", async () => {
    const fake = lostApp({ cards: [] });
    fake.on("set_smart_folder_scope", () => Promise.reject({ code: "message", message: "已过期" }));
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    fireEvent.click(await screen.findByRole("button", { name: "改用整个图库" }));
    await screen.findByText(/已过期/);
    expect(await screen.findByRole("button", { name: "横图 范围不可用" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "改用整个图库" }));
    await waitFor(() => expect(fake.calls("set_smart_folder_scope")).toHaveLength(2));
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
