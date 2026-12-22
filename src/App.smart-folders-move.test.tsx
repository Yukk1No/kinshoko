// 挪动智能文件夹后张数变了（Item #176 P0-1）：轻提示写去处与前后张数，带“撤销”放回原来的上级与位置。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { counts, deferred, menuItem, openL1, smartApp, smartNav, smartRow } from "./App.smart-folders.fixtures";
import type { SmartFolderCount } from "./bindings/SmartFolderCount";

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

/** 挪动答应以后张数读出来是 `after`（竖版 SF1a 原来 1 张）。 */
function movedApp(after: number) {
  let moved = false;
  const fake = smartApp({
    countsReply: () => (moved ? counts.map((c) => (c.id === "SF1a" ? { ...c, count: after } : c)) : counts),
  });
  fake.on("move_smart_folder", () => {
    moved = true;
    return "moved";
  });
  return fake;
}

/** 张数到了：行的无障碍名称带张数。 */
const counted = (name: string, count: number) => screen.findAllByRole("button", { name: `${name}（${count} 张）` });

describe("挪动后张数变了", () => {
  it("移到顶层：轻提示只说去了哪里和前后张数；撤销放回原来的上级和位置，撤销本身不再弹", async () => {
    const fake = movedApp(5);
    render(<App />);
    await openL1();
    await counted("竖版", 1);
    fireEvent.click(await menuItem(await smartRow("竖版"), "移到顶层"));
    expect(await screen.findByText("已移到顶层")).toBeTruthy();
    expect(screen.getByText("竖版：1 → 5 张")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("move_smart_folder")).toHaveLength(2));
    expect(fake.calls("move_smart_folder")[1]!.args).toEqual({
      libraryId: "L1",
      folderId: "SF1a",
      expectedToken: "moved",
      parent: "SF1",
      containingFolderId: null,
      position: 0,
    });
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    // 点了“撤销”轻提示收起，撤销回来不再弹一条。
    expect(screen.queryByText("已移到顶层")).toBeNull();
    expect(screen.queryByText(/^竖版：/)).toBeNull();
  });

  it("Alt + → 放进上面那个智能文件夹：写它的名字", async () => {
    let moved = false;
    const fake = smartApp({
      countsReply: () => (moved ? counts.map((c) => (c.id === "SF2" ? { ...c, count: 2 } : c)) : counts),
    });
    fake.on("move_smart_folder", () => {
      moved = true;
      return "moved";
    });
    render(<App />);
    await openL1();
    await counted("坏引用", 0);
    fireEvent.keyDown(await smartRow("坏引用"), { key: "ArrowRight", altKey: true });
    expect(await screen.findByText("已移到「横图」")).toBeTruthy();
    expect(screen.getByText("坏引用：0 → 2 张")).toBeTruthy();
  });

  it("张数没变不弹", async () => {
    const fake = movedApp(1);
    render(<App />);
    await openL1();
    await counted("竖版", 1);
    fireEvent.click(await menuItem(await smartRow("竖版"), "移到顶层"));
    await waitFor(() => expect(fake.calls("smart_folder_counts").length).toBeGreaterThan(1));
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    expect(screen.queryByText("已移到顶层")).toBeNull();
  });

  it("新张数到之前又挪了一次：只按后一次比", async () => {
    const slow = deferred<SmartFolderCount[]>();
    let reply: () => SmartFolderCount[] | Promise<SmartFolderCount[]> = () => counts;
    const fake = smartApp({ countsReply: () => reply() });
    fake.on("move_smart_folder", () => {
      reply = () => slow.promise;
      return "moved";
    });
    render(<App />);
    await openL1();
    await counted("竖版", 1);
    await counted("坏引用", 0);
    fireEvent.click(await menuItem(await smartRow("竖版"), "移到顶层"));
    await waitFor(() => expect(fake.calls("move_smart_folder")).toHaveLength(1));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.keyDown(await smartRow("坏引用"), { key: "ArrowUp", altKey: true });
    await waitFor(() => expect(fake.calls("move_smart_folder")).toHaveLength(2));
    await act(async () => slow.resolve(counts.map((c) => ({ ...c, count: c.count + 4 }))));
    expect(await screen.findByText("坏引用：0 → 4 张")).toBeTruthy();
    expect(screen.queryByText("竖版：1 → 5 张")).toBeNull();
  });

  it("前一次挪动还没答应就又挪了一次：前一次答应以后不弹，也不撤掉后一次的提示", async () => {
    const slowFirst = deferred<string>();
    let moves = 0;
    const fake = smartApp({
      countsReply: () =>
        moves > 0 ? counts.map((c) => (c.id === "SF2" || c.id === "SF1a" ? { ...c, count: c.count + 4 } : c)) : counts,
    });
    fake.on("move_smart_folder", () => {
      moves += 1;
      return moves === 1 ? slowFirst.promise : "moved";
    });
    render(<App />);
    await openL1();
    await counted("竖版", 1);
    await counted("坏引用", 0);
    fireEvent.click(await menuItem(await smartRow("竖版"), "移到顶层"));
    await waitFor(() => expect(fake.calls("move_smart_folder")).toHaveLength(1));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.keyDown(await smartRow("坏引用"), { key: "ArrowUp", altKey: true });
    expect(await screen.findByText("坏引用：0 → 4 张")).toBeTruthy();
    await act(async () => slowFirst.resolve("moved"));
    await act(async () => {
      await new Promise((done) => setTimeout(done, 80));
    });
    expect(screen.queryByText(/^竖版：/)).toBeNull();
    expect(screen.getByText("坏引用：0 → 4 张")).toBeTruthy();
  });

  it("挪动还没答应就收起了这个图库：答应以后也不弹", async () => {
    const slowMove = deferred<string>();
    let moved = false;
    const fake = smartApp({
      countsReply: () => (moved ? counts.map((c) => (c.id === "SF1a" ? { ...c, count: 5 } : c)) : counts),
    });
    fake.on("move_smart_folder", () => slowMove.promise);
    render(<App />);
    await openL1();
    await counted("竖版", 1);
    fireEvent.click(await menuItem(await smartRow("竖版"), "移到顶层"));
    await waitFor(() => expect(fake.calls("move_smart_folder")).toHaveLength(1));
    fireEvent.click(screen.getAllByRole("button", { name: "收起甲库" })[0] as HTMLElement);
    await waitFor(() => expect(screen.queryAllByRole("navigation", { name: "甲库的目录" })).toHaveLength(0));
    moved = true;
    await act(async () => slowMove.resolve("moved"));
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    expect(screen.queryByText("已移到顶层")).toBeNull();
  });

  it("新张数到之前收起了这个图库：不弹", async () => {
    const slow = deferred<SmartFolderCount[]>();
    let reply: () => SmartFolderCount[] | Promise<SmartFolderCount[]> = () => counts;
    const fake = smartApp({ countsReply: () => reply() });
    fake.on("move_smart_folder", () => {
      reply = () => slow.promise;
      return "moved";
    });
    render(<App />);
    await openL1();
    await counted("竖版", 1);
    fireEvent.click(await menuItem(await smartRow("竖版"), "移到顶层"));
    await waitFor(() => expect(fake.calls("move_smart_folder")).toHaveLength(1));
    // 在目录刚被移出 DOM 的微任务里交付张数。waitFor 可能等到被动效果清理后才返回。
    const nav = await smartNav();
    await new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (nav.isConnected) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      fireEvent.click(screen.getAllByRole("button", { name: "收起甲库" })[0] as HTMLElement);
    });
    expect(screen.queryAllByRole("navigation", { name: "甲库的目录" })).toHaveLength(0);
    await act(async () => slow.resolve(counts.map((c) => ({ ...c, count: c.count + 4 }))));
    expect(screen.queryByText("已移到顶层")).toBeNull();
  });

  it("新张数在收起的动画里到：目录还在，照常弹", async () => {
    const slow = deferred<SmartFolderCount[]>();
    let reply: () => SmartFolderCount[] | Promise<SmartFolderCount[]> = () => counts;
    const fake = smartApp({ countsReply: () => reply() });
    fake.on("move_smart_folder", () => {
      reply = () => slow.promise;
      return "moved";
    });
    render(<App />);
    await openL1();
    await counted("竖版", 1);
    fireEvent.click(await menuItem(await smartRow("竖版"), "移到顶层"));
    await waitFor(() => expect(fake.calls("move_smart_folder")).toHaveLength(1));
    const nav = await smartNav();
    fireEvent.click(screen.getAllByRole("button", { name: "收起甲库" })[0] as HTMLElement);
    expect(nav.isConnected).toBe(true);
    await act(async () => slow.resolve(counts.map((c) => ({ ...c, count: c.count + 4 }))));
    expect(nav.isConnected).toBe(true);
    expect(await screen.findByText("已移到顶层")).toBeTruthy();
  });
});
