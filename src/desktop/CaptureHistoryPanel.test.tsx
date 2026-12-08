import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import { tipText } from "../test/tip";
import { card, entry, ipc, now, settle, tile } from "./CaptureHistoryPanel.fixtures";

// 截图侧栏的单列画廊（#149）：渲染、画幅、点卡片钉住与缺图。动作与收藏另见 .actions / .collect。
vi.mock("../ipc", async () => (await import("./CaptureHistoryPanel.fixtures")).ipcModule);
vi.mock("../library/SaveDestination", async () => (await import("./CaptureHistoryPanel.fixtures")).savingModule);
vi.mock(
  "../library/workspaceDirectoriesMirror",
  async () => (await import("./CaptureHistoryPanel.fixtures")).memoryModule,
);

import { CaptureHistoryPanel } from "./CaptureHistoryPanel";
import { retryCaptureHistory } from "./desktopMirrors";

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
const clock = (minutesAgo: number) =>
  new Date(now - minutesAgo * 60_000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });

describe("截图侧栏：单列画廊", () => {
  it("空的时候只写“还没有截图。”，下面一颗“开始截图”，按它开始框选", async () => {
    await show([]);
    const pane = screen.getByRole("region", { name: "截图" });
    expect(
      within(pane)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["开始截图"]);
    expect(pane.textContent).toBe("还没有截图。开始截图");
    const start = within(pane).getByRole("button", { name: "开始截图" });
    expect(start.className).toBe("k-btn is-sm");
    // 快捷键在悬停提示里，不嵌在按钮上。
    expect(start.querySelector("kbd")).toBeNull();
    await act(async () => {
      fireEvent.click(start);
    });
    expect(ipc.start).toHaveBeenCalledTimes(1);
  });

  it("第一次读取时一列三块静止占位，面板标忙", async () => {
    ipc.history.mockReturnValue(new Promise(() => {}));
    render(<CaptureHistoryPanel />);
    const pane = screen.getByRole("region", { name: "截图" });
    expect(pane.getAttribute("aria-busy")).toBe("true");
    expect(pane.querySelectorAll(".capture-skeleton")).toHaveLength(3);
  });

  it("第一次就读不出来：面板里写原因，带“重试”", async () => {
    ipc.history.mockRejectedValueOnce({ code: "message", message: "读不出来" });
    render(<CaptureHistoryPanel />);
    await settle();
    expect(screen.getByText("读不出来").className).toBe("k-error-text");
    ipc.history.mockResolvedValue([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "重试" }));
    });
    await settle();
    expect(tile("s1")).toBeTruthy();
  });

  it("一列从新到旧；卡片带宽高比，比 0.85 还瘦的从顶上裁；缩略图按卡宽要", async () => {
    await show([
      entry("wide", 1),
      entry("tall", 2, { width: 300, height: 900 }),
      entry("square", 3, { width: 800, height: 800 }),
    ]);
    const tiles = [...document.querySelectorAll<HTMLElement>(".capture-gallery .capture-tile")];
    expect(tiles.map((t) => t.dataset.id)).toEqual(["wide", "tall", "square"]);
    expect(tiles.every((t) => t.classList.contains("k-media-card") && t.dataset.surface === "sheet")).toBe(true);
    expect(tile("wide").style.getPropertyValue("--capture-ratio")).toBe("1.7778");
    expect(tile("tall").dataset.crop).toBe("tall");
    expect(tile("square").dataset.crop).toBeUndefined();
    expect(tile("wide").querySelector("img")!.getAttribute("src")).toMatch(/^capture:\/\/wide\/thumb\?w=\d+$/);
  });

  it("全在同一天不画分段头；跨天时写“今天”“昨天”", async () => {
    await show([entry("a", 3), entry("b", 30)]);
    expect(document.querySelector(".capture-day-head")).toBeNull();
    cleanup();
    await show([entry("a", 3), entry("b", 24 * 60 + 5)]);
    expect([...document.querySelectorAll(".capture-day-head")].map((h) => h.textContent)).toEqual(["今天", "昨天"]);
    expect(document.querySelector(".capture-day-head")!.className).toContain("k-description");
  });

  it("卡片的读屏名称写时间、尺寸与状态；卡片上不再重复写“截图”", async () => {
    await show([
      entry("s1", 0, { pinned: true, collected: [{ libraryId: "B", imageId: "i1" }], collectionState: "collected" }),
      entry("s2", 27, { width: 412, height: 380 }),
    ]);
    expect(card("s1").getAttribute("aria-label")).toBe(`${clock(0)}，1600 × 900，已钉住，已收藏到「人物参考」`);
    expect(card("s2").getAttribute("aria-label")).toBe(`${clock(27)}，412 × 380`);
    expect(document.querySelector(".capture-gallery")!.textContent).not.toContain("截图");
    // 左下的状态胶囊：钉住与收藏合在一枚里，读屏已经从名称读到，不再读一遍。
    const status = tile("s1").querySelector(".capture-tile-status")!;
    expect(status.getAttribute("aria-hidden")).toBe("true");
    expect(status.children).toHaveLength(2);
    expect(tile("s2").querySelector(".capture-tile-status")).toBeNull();
  });

  it("悬停卡片：提示写主动作、尺寸与多久以前", async () => {
    vi.useRealTimers();
    await show([entry("s1", 0, { pinned: true, createdAt: Date.now() - 5 * 60_000 })]);
    const text = await tipText(card("s1"));
    expect(text).toContain("提到最前");
    expect(text).toContain("1600 × 900");
    expect(text).toMatch(/分钟前/);
  });

  it("四角与底条的按钮只给指针用：每张卡片只占一个 Tab 位", async () => {
    await show([entry("s1", 3)]);
    const buttons = [...tile("s1").querySelectorAll("button")];
    expect(buttons.filter((b) => b.tabIndex !== -1)).toEqual([card("s1")]);
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      `${clock(3)}，1600 × 900`,
      "选择",
      `删除 ${clock(3)}`,
      "复制",
      "收藏",
      "查看大图",
    ]);
  });

  it("点卡片钉住：桌面上已有就提到最前（recallOrPin）；Enter 同样", async () => {
    await show([entry("s1", 3), entry("s2", 5, { pinned: true })]);
    await act(async () => {
      fireEvent.click(card("s1"), { detail: 1 });
    });
    expect(ipc.pin).toHaveBeenLastCalledWith("s1", "recallOrPin");
    card("s2").focus();
    await act(async () => {
      fireEvent.keyDown(card("s2"), { key: "Enter" });
    });
    expect(ipc.pin).toHaveBeenLastCalledWith("s2", "recallOrPin");
    expect(ipc.pin).toHaveBeenCalledTimes(2);
  });

  it("右键已钉住的卡片：提到最前 · 再钉一张（duplicate） · 查看大图 · 复制 · 收藏 · 收藏到… · ─ · 删除", async () => {
    await show([entry("s1", 3, { pinned: true })]);
    fireEvent.contextMenu(card("s1"));
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent?.replace(/(Enter|Space|Ctrl C|Delete)$/, "")),
    ).toEqual(["提到最前", "再钉一张", "查看大图", "复制", "收藏", "收藏到…", "删除"]);
    await act(async () => {
      fireEvent.click(within(menu).getByRole("menuitem", { name: /再钉一张/ }));
    });
    expect(ipc.pin).toHaveBeenCalledWith("s1", "duplicate");
  });

  it("读不出图：斜纹加警示图标，不显示裂图；点它不钉住，复制、收藏与查看大图不可用，删除还在", async () => {
    await show([entry("s1", 3)]);
    fireEvent.error(tile("s1").querySelector("img")!);
    expect(tile("s1").querySelector("img")).toBeNull();
    expect(tile("s1").querySelector(".capture-tile-missing .k-warn-icon")).toBeTruthy();
    await act(async () => {
      fireEvent.click(card("s1"), { detail: 1 });
    });
    expect(ipc.pin).not.toHaveBeenCalled();
    for (const name of ["复制", "收藏", "查看大图"])
      expect(within(tile("s1")).getByRole("button", { name }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(tile("s1")).getByRole("button", { name: "复制" }));
    expect(ipc.copy).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(tile("s1")).getByRole("button", { name: `删除 ${clock(3)}` }));
    });
    expect(ipc.remove).toHaveBeenCalledWith(["s1"]);
  });

  it("删掉的卡片卸载后，焦点落到下一张，不掉回 body", async () => {
    await show([entry("s1", 1), entry("s2", 2), entry("s3", 3)]);
    card("s2").focus();
    await act(async () => {
      fireEvent.keyDown(card("s2"), { key: "Delete" });
    });
    expect(ipc.remove).toHaveBeenCalledWith(["s2"]);
    // 后端删完发出变化，列表重读。
    ipc.history.mockResolvedValue([entry("s1", 1), entry("s3", 3)]);
    await act(async () => {
      retryCaptureHistory();
    });
    await settle();
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(document.activeElement).toBe(card("s3"));
  });
});
