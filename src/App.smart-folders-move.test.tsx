import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { suggestScope } from "./library/smartFolderMove";
import {
  smartFolders,
  smartFolder,
  type as searchFor,
  textQuery,
  deferred,
  menuItem,
  openL1,
  smartApp,
  smartNav,
  smartRow,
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

const moveOut = async () => fireEvent.click(await menuItem(await smartRow("竖版"), "移到顶层"));
const intoOrdinary = async () => fireEvent.keyDown(await smartRow("横图"), { key: "ArrowRight", altKey: true });
describe("挪动只改位置", () => {
  it("移出仍查原智能夹，双击只改一次，撤销只还原范围", async () => {
    const fake = smartApp();
    const reply = deferred<string>();
    fake.on("set_smart_folder_scope", () => reply.promise);
    render(<App />);
    await openL1();
    await moveOut();
    await screen.findByText("仍只查「横图」内");
    expect(fake.calls("set_smart_folder_scope")).toHaveLength(0);
    const action = screen.getByRole("button", { name: "改查全库" });
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() => expect(fake.calls("set_smart_folder_scope")).toHaveLength(1));
    expect(fake.calls("set_smart_folder_scope")[0]?.args).toEqual({
      libraryId: "L1",
      folderId: "SF1a",
      expectedToken: "moved",
      scope: { kind: "library" },
    });
    await act(async () => reply.resolve("changed"));
    await screen.findByText("已改为查整个图库");
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() =>
      expect(fake.calls("set_smart_folder_scope")[1]?.args).toEqual({
        libraryId: "L1",
        folderId: "SF1a",
        expectedToken: "changed",
        scope: { kind: "smartFolder", id: "SF1" },
      }),
    );
    expect(fake.calls("move_smart_folder")).toHaveLength(1);
  });
  it("全库移进非空普通夹，点动作才限于该夹", async () => {
    const fake = smartApp();
    fake.on("set_smart_folder_scope", () => "changed");
    render(<App />);
    await openL1();
    await intoOrdinary();
    await screen.findByText("「横图」仍查整个图库");
    expect(fake.calls("set_smart_folder_scope")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "仅查「参考」" }));
    await screen.findByText("已改为仅查「参考」");
    expect(fake.calls("set_smart_folder_scope")[0]?.args.scope).toEqual({ kind: "folder", id: "R" });
  });
  it("关闭建议不改范围", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    await moveOut();
    await screen.findByText("仍只查「横图」内");
    fireEvent.click(screen.getByRole("button", { name: "关闭提示" }));
    expect(fake.calls("set_smart_folder_scope")).toHaveLength(0);
  });
  it("过期写入失败不提供撤销", async () => {
    const fake = smartApp();
    fake.on("set_smart_folder_scope", () => Promise.reject({ code: "message", message: "已过期" }));
    render(<App />);
    await openL1();
    await moveOut();
    fireEvent.click(await screen.findByRole("button", { name: "改查全库" }));
    await screen.findByText(/已过期/);
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
  });
  it("移进空普通夹和智能夹只写位置", async () => {
    const fake = smartApp({ descendants: { R: 0 } });
    render(<App />);
    await openL1();
    await intoOrdinary();
    fireEvent.keyDown(await smartRow("坏引用"), { key: "ArrowRight", altKey: true });
    await waitFor(() => expect(fake.calls("move_smart_folder")).toHaveLength(2));
    expect(screen.queryByText(/仍查整个图库/)).toBeNull();
    expect(fake.calls("set_smart_folder_scope")).toHaveLength(0);
  });
  it.each(["folder", "smartFolder"] as const)("限定 %s 移到其他父位置才建议全库", (kind) => {
    const row = { ...smartFolder("child", "竖版", "previous", 0, textQuery("竖")), scope: { kind, id: "origin" } };
    for (const [parent, smart, members] of [
      [null, false, undefined],
      ["empty", false, 0],
      ["full", false, 3],
      ["another", true, undefined],
      ["origin", kind !== "smartFolder", 0],
    ] as const) {
      expect(suggestScope(row, parent, smart, members)).toEqual({ kind: "library" });
    }
    expect(suggestScope(row, "origin", kind === "smartFolder", 2)).toBeNull();
    expect(suggestScope(row, "previous", true, undefined)).toBeNull();
  });
  it("限定智能夹移进空普通夹，点击建议才改查全库", async () => {
    const fake = smartApp({
      descendants: { R: 0 },
      folders: [{ ...smartFolders[0], scope: { kind: "smartFolder", id: "SF2" } }, ...smartFolders.slice(1)],
    });
    fake.on("set_smart_folder_scope", () => "changed");
    render(<App />);
    await openL1();
    await intoOrdinary();
    await screen.findByText("仍只查「坏引用」内");
    expect(fake.calls("set_smart_folder_scope")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "改查全库" }));
    await screen.findByText("已改为查整个图库");
    expect(fake.calls("set_smart_folder_scope")[0]?.args.scope).toEqual({ kind: "library" });
  });
  it("旧移动迟到不覆盖新建议", async () => {
    const fake = smartApp();
    const slow = deferred<string>();
    fake.on("move_smart_folder", (args) => (args.folderId === "SF1a" ? slow.promise : "next"));
    render(<App />);
    await openL1();
    await moveOut();
    await intoOrdinary();
    await screen.findByText("「横图」仍查整个图库");
    await act(async () => slow.resolve("old"));
    expect(screen.queryByText("仍只查「横图」内")).toBeNull();
    expect(screen.getByText("「横图」仍查整个图库")).toBeTruthy();
  });
  it("只收纳智能夹时普通祖先隐藏零，空墙给展开提示，仍可查找", async () => {
    smartApp({
      folders: [...smartFolders, smartFolder("nested", "蓝发", null, 0, textQuery("蓝"), "PH")],
      cards: [],
      descendants: { P: 0, PH: 0, R: 0, RH: 0 },
    });
    render(<App />);
    await openL1();
    await smartRow("蓝发");
    const nav = await smartNav();
    const row = (id: string) => nav.querySelector('button[data-folder-id="' + id + '"]')!;
    expect(row("P").getAttribute("aria-label")).toBe("人物");
    expect(row("PH").getAttribute("aria-label")).toBe("发型");
    expect(row("RH").getAttribute("aria-label")).toBe("发型（0 张）");
    fireEvent.click(row("P"));
    await screen.findByText("展开后可打开智能文件夹");
    await searchFor("不存在");
    await screen.findByRole("button", { name: "清除条件" });
    expect(screen.queryByText("展开后可打开智能文件夹")).toBeNull();
  });
});
