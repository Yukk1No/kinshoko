import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import { card, deleteReceipt, entry, ipc, now, settle, tile } from "./CaptureHistoryPanel.fixtures";

// 截图侧栏的动作（#149）：复制、零确认删除与 8 秒撤销、多选与纸底 Dock、清理未收藏。
vi.mock("../ipc", async () => (await import("./CaptureHistoryPanel.fixtures")).ipcModule);
vi.mock("../library/SaveDestination", async () => (await import("./CaptureHistoryPanel.fixtures")).savingModule);
vi.mock(
  "../library/workspaceDirectoriesMirror",
  async () => (await import("./CaptureHistoryPanel.fixtures")).memoryModule,
);

import { CaptureHistoryPanel } from "./CaptureHistoryPanel";
import { retryCaptureHistory } from "./desktopMirrors";
import { useState } from "react";

function WithPreview({ host }: { host: HTMLElement }) {
  const [id, onChange] = useState<string | null>(null);
  return <CaptureHistoryPanel preview={{ host, id, onChange }} />;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

async function show(entries: CaptureEntry[]) {
  ipc.history.mockResolvedValue(entries);
  render(<CaptureHistoryPanel />);
  await settle();
}
const bar = (id: string, name: string) => within(tile(id)).getByRole("button", { name });
const toast = (title: string) => screen.findByText(title, { selector: ".k-toast-title" });

describe("截图侧栏：动作", () => {
  it("复制：底条按钮与 Ctrl C 都复制这一张，复制完提示“已复制”", async () => {
    await show([entry("s1", 3), entry("s2", 5)]);
    await act(async () => {
      fireEvent.click(bar("s1", "复制"));
    });
    expect(ipc.copy).toHaveBeenLastCalledWith("s1");
    expect(await toast("已复制")).toBeTruthy();
    card("s2").focus();
    await act(async () => {
      fireEvent.keyDown(card("s2"), { key: "c", ctrlKey: true });
    });
    expect(ipc.copy).toHaveBeenLastCalledWith("s2");
    // 复制不会顺带钉住。
    expect(ipc.pin).not.toHaveBeenCalled();
  });

  it("等删除回执时新勾的截图，回执到了仍勾着", async () => {
    await show([entry("s1", 3), entry("s2", 5), entry("s3", 7)]);
    fireEvent.click(card("s1"), { ctrlKey: true });
    let reply!: (receipt: ReturnType<typeof deleteReceipt>) => void;
    ipc.remove.mockReturnValueOnce(new Promise((done) => (reply = done)));
    fireEvent.keyDown(card("s1"), { key: "Delete" });
    expect(ipc.remove).toHaveBeenCalledWith(["s1"]);
    fireEvent.click(card("s3"), { ctrlKey: true });
    await act(async () => reply(deleteReceipt(["s1"])));
    expect(tile("s1").dataset.selected).toBeUndefined();
    expect(tile("s3").dataset.selected).toBe("true");
  });

  it("删除不先确认；提示“已删除”带“撤销”，撤销用回执里的凭据", async () => {
    await show([entry("s1", 3, { pinned: true }), entry("s2", 5)]);
    await act(async () => {
      fireEvent.click(within(tile("s1")).getByRole("button", { name: /^删除 / }));
    });
    expect(ipc.remove).toHaveBeenCalledWith(["s1"]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await toast("已删除")).toBeTruthy();
    // 删的那张还钉在桌面上：钉图仍会保留。
    expect(screen.getByText("桌面上的钉图仍会保留")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    expect(ipc.undo).toHaveBeenCalledWith("tok-1");
    // 撤销了就不再放掉那批（提示随“撤销”关掉，onClose 不放掉）。
    await settle();
    expect(ipc.forget).not.toHaveBeenCalled();
  });

  it.each([true, false])("删除缺图再撤销：只重新加载恢复的那张（撤销前列表已刷新 %s）", async (refreshed) => {
    const entries = [entry("a", 1), entry("b", 2)];
    await show(entries);
    for (const id of ["a", "b"]) fireEvent.error(tile(id).querySelector("img")!);
    await act(async () => {
      fireEvent.keyDown(card("a"), { key: "Delete" });
    });
    if (refreshed) {
      ipc.history.mockResolvedValue(entries.slice(1));
      await act(async () => retryCaptureHistory());
      expect(tile("a")).toBeNull();
    }
    ipc.undo.mockResolvedValueOnce({ restoredIds: ["a"], clippedIds: [] });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    ipc.history.mockResolvedValue([...entries]);
    await act(async () => retryCaptureHistory());
    expect(tile("a").querySelector("img")).not.toBeNull();
    expect(tile("b").querySelector("img")).toBeNull();
  });

  it.each([1, 0])("撤销时截图历史已满，显示实际恢复的 %i 张", async (count) => {
    await show([entry("s1", 1), entry("s2", 2)]);
    card("s1").focus();
    fireEvent.keyDown(card("s1"), { key: "a", ctrlKey: true });
    await act(async () => {
      fireEvent.keyDown(card("s1"), { key: "Delete" });
    });
    const ids = ["s1", "s2"];
    ipc.undo.mockResolvedValueOnce({ restoredIds: ids.slice(0, count), clippedIds: ids.slice(count) });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    expect(screen.getByText(`已恢复 ${count} 张`)).toBeTruthy();
    expect(screen.getByText("只保留最近 10 张截图和仍钉着的截图")).toBeTruthy();
  });

  it("撤销写入失败后重试仍在原来 8 秒到期，悬停不延长", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(now);
    ipc.remove.mockResolvedValueOnce({ ...deleteReceipt(["s1"]), expiresAtMs: now + 8000 });
    await show([entry("s1", 1)]);
    await act(async () => {
      fireEvent.click(within(tile("s1")).getByRole("button", { name: /^删除 / }));
    });
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    ipc.undo.mockRejectedValueOnce({ code: "message", message: "写不进" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    fireEvent.mouseEnter(screen.getByText("写不进").closest(".k-toast")!);
    await act(async () => vi.advanceTimersByTimeAsync(1999));
    expect(screen.getByRole("button", { name: "撤销" })).toBeTruthy();
    expect(ipc.forget).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(ipc.forget).toHaveBeenCalledExactlyOnceWith("tok-1");
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
  });

  it("撤销失败返回时已经到期，只报原因", async () => {
    await show([entry("s1", 1)]);
    const pending = Promise.withResolvers<never>();
    ipc.undo.mockReturnValueOnce(pending.promise);
    await act(async () => {
      fireEvent.click(within(tile("s1")).getByRole("button", { name: /^删除 / }));
    });
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    vi.setSystemTime(now + 8000);
    await act(async () => pending.reject({ code: "message", message: "写不进" }));
    expect(screen.getByText("写不进").closest(".k-toast")!.querySelector(".k-toast-action")).toBeNull();
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
  });

  it("上一批撤销迟到的失败不会给新的一批多加重试按钮", async () => {
    await show([entry("s1", 1), entry("s2", 2)]);
    const pending = Promise.withResolvers<never>();
    ipc.undo.mockReturnValueOnce(pending.promise);
    for (const id of ["s1", "s2"]) {
      ipc.remove.mockResolvedValueOnce(deleteReceipt([id], id));
      await act(async () => {
        fireEvent.click(within(tile(id)).getByRole("button", { name: /^删除 / }));
      });
      if (id === "s1") {
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "撤销" }));
        });
      }
    }
    await act(async () => pending.reject({ code: "message", message: "写不进" }));
    expect(document.querySelectorAll('.k-toast button[aria-label="撤销"]')).toHaveLength(1);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    expect(ipc.undo.mock.calls).toEqual([["s1"], ["s2"]]);
  });

  it("到了后端的撤销时限：提示自己关掉，不再给“撤销”（悬停暂停计时也一样）", async () => {
    // 计时也走假时钟：时限前一毫秒还在，到点就关，和机器快慢无关。
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(now);
    // 时限比提示自己的 8 秒长：悬停若没有暂停提示的计时，提示会先于时限关掉，下面第一条断言就不成立。
    const limit = 9000;
    ipc.remove.mockResolvedValueOnce({ ...deleteReceipt(["s1"], "tok-e"), expiresAtMs: now + limit });
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(within(tile("s1")).getByRole("button", { name: /^删除 / }));
    });
    const title = screen.getByText("已删除", { selector: ".k-toast-title" });
    fireEvent.mouseEnter(title.closest(".k-toast")!);
    await act(async () => vi.advanceTimersByTimeAsync(limit - 1));
    expect(ipc.forget).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "撤销" })).toBeTruthy();
    // 时限一到提示自己关掉（onClose 放掉那批），不等悬停结束。
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(ipc.forget).toHaveBeenCalledExactlyOnceWith("tok-e");
  });

  it("提示关掉而没有撤销：放掉后端留着的那批", async () => {
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(within(tile("s1")).getByRole("button", { name: /^删除 / }));
    });
    await toast("已删除");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "关闭提示" }));
    });
    await waitFor(() => expect(ipc.forget).toHaveBeenCalledWith("tok-1"));
  });

  it("新的删除顶掉旧的撤销提示；过了时限再撤销只说原因", async () => {
    await show([entry("s1", 3), entry("s2", 5)]);
    ipc.remove.mockResolvedValueOnce(deleteReceipt(["s1"], "tok-a"));
    await act(async () => {
      fireEvent.click(within(tile("s1")).getByRole("button", { name: /^删除 / }));
    });
    await toast("已删除");
    ipc.remove.mockResolvedValueOnce(deleteReceipt(["s2"], "tok-b"));
    await act(async () => {
      fireEvent.click(within(tile("s2")).getByRole("button", { name: /^删除 / }));
    });
    await waitFor(() => expect(ipc.forget).toHaveBeenCalledWith("tok-a"));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "撤销" })).toHaveLength(1));
    ipc.undo.mockRejectedValueOnce({ code: "captureUndoExpired" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    expect(ipc.undo).toHaveBeenCalledWith("tok-b");
    expect(await screen.findByText("已过撤销时限")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
  });

  it("没删到任何一张（空回执）：不给撤销提示", async () => {
    await show([entry("s1", 3)]);
    ipc.remove.mockResolvedValueOnce(deleteReceipt([], null));
    await act(async () => {
      fireEvent.click(within(tile("s1")).getByRole("button", { name: /^删除 / }));
    });
    await settle();
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
  });

  it("多选：点右上的勾进入多选，此后点卡片只切换选中、不钉住；纸底 Dock 写已选张数", async () => {
    await show([entry("s1", 1), entry("s2", 2), entry("s3", 3)]);
    fireEvent.click(within(tile("s1")).getByRole("checkbox", { name: "选择" }));
    expect(tile("s1").dataset.selected).toBe("true");
    expect(document.querySelector(".capture-gallery")!.hasAttribute("data-multi")).toBe(true);
    // 焦点交还卡片：Space、Enter 归面板的快捷键，不会再点一次勾。
    expect(document.activeElement).toBe(card("s1"));
    fireEvent.click(card("s2"), { detail: 1 });
    expect(tile("s2").dataset.selected).toBe("true");
    expect(ipc.pin).not.toHaveBeenCalled();
    const dock = screen.getByRole("toolbar", { name: "已选截图" });
    expect(dock.textContent).toContain("已选 2");
    // 再点一次取消选中。
    fireEvent.click(card("s2"), { detail: 1 });
    expect(tile("s2").dataset.selected).toBeUndefined();
  });

  it("Ctrl A 全选，Dock 删除成批删掉（不先确认），Esc 退出选择", async () => {
    await show([entry("s1", 1), entry("s2", 2)]);
    card("s1").focus();
    fireEvent.keyDown(card("s1"), { key: "a", ctrlKey: true });
    expect(screen.getByRole("toolbar", { name: "已选截图" }).textContent).toContain("已选 2");
    fireEvent.keyDown(card("s1"), { key: "Escape" });
    expect(screen.queryByRole("toolbar", { name: "已选截图" })).toBeNull();
    fireEvent.keyDown(card("s1"), { key: "a", ctrlKey: true });
    await act(async () => {
      fireEvent.click(within(screen.getByRole("toolbar", { name: "已选截图" })).getByRole("button", { name: /^删除/ }));
    });
    expect(ipc.remove).toHaveBeenCalledWith(["s1", "s2"]);
    expect(await toast("已删除 2 张")).toBeTruthy();
    expect(screen.queryByRole("toolbar", { name: "已选截图" })).toBeNull();
  });

  it.each(["Delete", "Backspace"])("多选时 %s 只删选中的一批，松开再按才删下一张", async (key) => {
    await show([entry("s1", 1), entry("s2", 2), entry("s3", 3)]);
    card("s1").focus();
    fireEvent.keyDown(card("s1"), { key: "ArrowDown", shiftKey: true });
    expect(document.activeElement).toBe(card("s2"));
    await act(async () => {
      fireEvent.keyDown(card("s2"), { key });
    });
    expect(ipc.remove).toHaveBeenCalledExactlyOnceWith(["s1", "s2"]);
    ipc.history.mockResolvedValue([entry("s3", 3)]);
    act(() => retryCaptureHistory());
    await waitFor(() => expect(document.activeElement).toBe(card("s3")));
    await act(async () => {
      fireEvent.keyDown(card("s3"), { key, repeat: true });
    });
    expect(ipc.remove).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(card("s3"), { key });
    await act(async () => {
      fireEvent.keyDown(card("s3"), { key });
    });
    expect(ipc.remove).toHaveBeenCalledTimes(2);
    expect(ipc.remove).toHaveBeenLastCalledWith(["s3"]);
  });

  it("收藏对话框里按 Delete、Ctrl A：不删、不改选中", async () => {
    await show([entry("s1", 1), entry("s2", 2)]);
    fireEvent.click(within(tile("s1")).getByRole("checkbox", { name: "选择" }));
    fireEvent.contextMenu(card("s1"));
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: /^收藏到…/ }));
    const confirm = within(await screen.findByRole("dialog", { name: "收藏截图" })).getByRole("button", {
      name: "确认",
    });
    fireEvent.keyDown(confirm, { key: "Delete" });
    fireEvent.keyDown(confirm, { key: "a", ctrlKey: true });
    await settle();
    expect(ipc.remove).not.toHaveBeenCalled();
    expect(tile("s2").dataset.selected).toBeUndefined();
    expect(tile("s1").dataset.selected).toBe("true");
  });

  it("删除失败：报原因，多选保持原样", async () => {
    await show([entry("s1", 1), entry("s2", 2)]);
    card("s1").focus();
    fireEvent.keyDown(card("s1"), { key: "a", ctrlKey: true });
    ipc.remove.mockRejectedValueOnce({ code: "message", message: "写不进" });
    await act(async () => {
      fireEvent.keyDown(card("s1"), { key: "Delete" });
    });
    expect(await screen.findByText("写不进")).toBeTruthy();
    expect(screen.getByRole("toolbar", { name: "已选截图" }).textContent).toContain("已选 2");
  });

  it("右键选中的几张：钉住（N 张）逐张召回或钉住", async () => {
    await show([entry("s1", 1), entry("s2", 2)]);
    card("s1").focus();
    fireEvent.keyDown(card("s1"), { key: "a", ctrlKey: true });
    fireEvent.contextMenu(card("s2"));
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    await act(async () => {
      fireEvent.click(within(menu).getByRole("menuitem", { name: "钉住（2 张）" }));
    });
    await waitFor(() => expect(ipc.pin).toHaveBeenCalledTimes(2));
    expect(ipc.pin.mock.calls).toEqual([
      ["s1", "recallOrPin"],
      ["s2", "recallOrPin"],
    ]);
  });

  it("空白处右键：全选与清理未收藏；清理不先确认，提示带撤销", async () => {
    await show([entry("s1", 1), entry("s2", 2, { pinned: true })]);
    fireEvent.contextMenu(document.querySelector(".capture-gallery")!);
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent?.replace(/Ctrl A$/, "")),
    ).toEqual(["全选", "清理未收藏"]);
    await act(async () => {
      fireEvent.click(within(menu).getByRole("menuitem", { name: "清理未收藏" }));
    });
    expect(ipc.clear).toHaveBeenCalledTimes(1);
    expect(await toast("已清理 1 张")).toBeTruthy();
    expect(screen.getByRole("button", { name: "撤销" })).toBeTruthy();
  });

  it("清理未收藏也删钉着的未收藏截图：提示写钉图仍会保留", async () => {
    ipc.clear.mockResolvedValueOnce(deleteReceipt(["s1"]));
    await show([entry("s1", 1, { pinned: true })]);
    fireEvent.contextMenu(document.querySelector(".capture-gallery")!);
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    await act(async () => {
      fireEvent.click(within(menu).getByRole("menuitem", { name: "清理未收藏" }));
    });
    expect(await toast("已清理 1 张")).toBeTruthy();
    expect(screen.getByText("桌面上的钉图仍会保留")).toBeTruthy();
  });

  it("全都已收藏：空白处右键没有“清理未收藏”", async () => {
    await show([entry("s1", 1, { collectionState: "collected", collected: [{ libraryId: "B", imageId: "i" }] })]);
    fireEvent.contextMenu(document.querySelector(".capture-gallery")!);
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    expect(within(menu).queryByRole("menuitem", { name: "清理未收藏" })).toBeNull();
  });

  it("大图里只用普通 Delete 删除正在看的截图，忽略连发、组合键和输入法按键", async () => {
    ipc.history.mockResolvedValue([entry("s1", 1), entry("s2", 2)]);
    render(<WithPreview host={document.body} />);
    await settle();
    fireEvent.click(bar("s2", "查看大图"));
    const viewer = await screen.findByRole("region", { name: "原图查看器" });
    for (const init of [
      { repeat: true },
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      fireEvent.keyDown(viewer, { key: "Delete", ...init });
    }
    fireEvent.keyDown(viewer, { key: "Backspace" });
    await settle();
    expect(ipc.remove).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.keyDown(viewer, { key: "Delete" });
    });
    expect(ipc.remove).toHaveBeenCalledExactlyOnceWith(["s2"]);
  });

  it("大图里：Enter 落在按钮上时按按钮，不钉住；落在画面上才钉住", async () => {
    ipc.history.mockResolvedValue([entry("s1", 3)]);
    const host = document.createElement("div");
    document.body.append(host);
    render(<WithPreview host={host} />);
    await settle();
    card("s1").focus();
    fireEvent.keyDown(card("s1"), { key: " " });
    const viewer = await waitFor(() => {
      const found = host.querySelector<HTMLElement>(".capture-viewer");
      expect(found).not.toBeNull();
      return found!;
    });
    const button = viewer.querySelector<HTMLButtonElement>("button")!;
    for (const key of ["Enter", " "]) {
      expect(fireEvent.keyDown(button, { key })).toBe(true);
      for (const init of [
        { repeat: true },
        { isComposing: true },
        { keyCode: 229 },
        { ctrlKey: true },
        { altKey: true },
      ]) {
        expect(fireEvent.keyDown(viewer.querySelector(".viewer-stage")!, { key, ...init })).toBe(true);
      }
    }
    expect(ipc.pin).not.toHaveBeenCalled();
    expect(host.querySelector(".capture-viewer")).not.toBeNull();
    fireEvent.keyDown(viewer.querySelector(".viewer-stage")!, { key: "Enter" });
    expect(ipc.pin).toHaveBeenCalledWith("s1", "recallOrPin");
    host.remove();
  });

  it("大图开着时换一张：缩放与翻转回到新的一张的默认", async () => {
    ipc.history.mockResolvedValue([entry("s1", 1), entry("s2", 2)]);
    const host = document.createElement("div");
    document.body.append(host);
    render(<WithPreview host={host} />);
    await settle();
    fireEvent.click(bar("s1", "查看大图"));
    const first = await waitFor(() => host.querySelector<HTMLElement>(".capture-viewer")!);
    fireEvent.click(bar("s2", "查看大图"));
    await waitFor(() => expect(host.querySelector(".capture-viewer")).not.toBe(first));
    host.remove();
  });

  describe("大图开合（#1108）：淡入淡出，不飞", () => {
    const open = async (entries: CaptureEntry[]) => {
      document.documentElement.style.setProperty("--t", "40ms");
      ipc.history.mockResolvedValue(entries);
      const host = document.createElement("div");
      document.body.append(host);
      render(<WithPreview host={host} />);
      await settle();
      fireEvent.click(bar("s1", "查看大图"));
      const viewer = await waitFor(() => host.querySelector<HTMLElement>(".capture-viewer")!);
      return { host, viewer };
    };
    afterEach(() => document.documentElement.style.removeProperty("--t"));

    it("打开淡入，没有飞行元素", async () => {
      const { host, viewer } = await open([entry("s1", 1)]);
      expect(viewer.dataset.flight).toBe("fade-in");
      expect(host.querySelector(".viewer-flier")).toBeNull();
      host.remove();
    });

    it.each([
      ["返回按钮", (viewer: HTMLElement) => fireEvent.click(viewer.querySelector(".viewer-back")!)],
      ["Space", (viewer: HTMLElement) => fireEvent.keyDown(viewer.querySelector(".viewer-stage")!, { key: " " })],
      ["Esc", (viewer: HTMLElement) => fireEvent.keyDown(viewer.querySelector(".viewer-stage")!, { key: "Escape" })],
    ])("%s 收起：淡出后才卸下，焦点当场回到那张截图", async (_, close) => {
      const { host, viewer } = await open([entry("s1", 1)]);
      close(viewer);
      expect(viewer.dataset.flight).toBe("fade-out");
      expect(viewer.hasAttribute("inert")).toBe(true);
      await waitFor(() => expect(host.querySelector(".capture-viewer")).toBeNull());
      expect(tile("s1").contains(document.activeElement)).toBe(true);
      host.remove();
    });
  });

  it("钉住失败：提示写原因", async () => {
    ipc.pin.mockRejectedValueOnce({ code: "pinCaptureGone" });
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(card("s1"), { detail: 1 });
    });
    expect(await screen.findByText("这张截图已删除")).toBeTruthy();
  });
});
