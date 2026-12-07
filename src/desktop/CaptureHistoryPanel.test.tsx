import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureEntry } from "../bindings/CaptureEntry";

// 截图面板（#62）的界面接线；IPC 与保存目标对话框用替身。
const ipc = vi.hoisted(() => ({
  history: vi.fn(),
  collect: vi.fn(() => Promise.resolve()),
  remove: vi.fn(() => Promise.resolve()),
  pin: vi.fn(() => Promise.resolve()),
  copy: vi.fn(() => Promise.resolve()),
}));
const saving = vi.hoisted(() => {
  const provider = (id: string) => ({
    registration: { library: { id, name: id, root: `D:/${id}` }, unavailable: null },
    sidebar: { folders: [] },
  });
  return {
    refresh: vi.fn(),
    providers: [provider("A"), provider("B")],
    memory: {
      importDestination: { libraryId: "A", folderId: null },
      pixivDestination: { libraryId: "A", folderId: null },
      captureDestination: { libraryId: "B", folderId: null },
    },
  };
});
vi.mock("../library/workspaceDirectoriesMirror", () => ({ refreshSaveMemory: saving.refresh }));
vi.mock("../ipc", () => ({
  captureHistory: ipc.history,
  captureUrl: (id: string) => `capture://${id}`,
  collectCapture: ipc.collect,
  copyCapture: ipc.copy,
  deleteCapture: ipc.remove,
  pinCapture: ipc.pin,
}));
vi.mock("../library/SaveDestination", () => ({
  folderChoices: () => [],
  useSaveDestination: () => ({ providers: saving.providers, memory: saving.memory }),
  SaveDestinationDialog: ({
    title,
    initial,
    onConfirm,
    onClose,
  }: {
    title: string;
    initial: unknown;
    onConfirm: (d: unknown) => Promise<unknown>;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label={title} data-initial={JSON.stringify(initial)}>
      <button type="button" onClick={() => void onConfirm({ libraryId: "lib-a", folderId: null }).then(onClose)}>
        确认收藏
      </button>
    </div>
  ),
}));

import { CaptureHistoryPanel } from "./CaptureHistoryPanel";

const now = new Date(2026, 9, 10, 14, 40).getTime();
const entry = (id: string, minutesAgo: number, extra: Partial<CaptureEntry> = {}): CaptureEntry => ({
  id,
  width: 412,
  height: 380,
  createdAt: now - minutesAgo * 60_000,
  pinned: false,
  collected: [],
  collectionState: "uncollected",
  ...extra,
});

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
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}
const row = (name: string) => screen.getByText(name).closest("li")!;

describe("截图面板", () => {
  it("面板只放截图列表：没有截图入口，也没有说明句", async () => {
    await show([]);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByRole("region", { name: "截图" }).textContent).toBe("还没有截图。");
  });

  it("操作只有图标，键盘聚焦或悬停时提示写出它做什么", async () => {
    vi.useRealTimers();
    await show([entry("s1", 3)]);
    const item = screen.getByRole("listitem");
    for (const name of ["收藏到图库", "钉到桌面", "复制到剪贴板"])
      expect(within(item).getByRole("button", { name }).textContent).toBe("");
    const pin = within(item).getByRole("button", { name: "钉到桌面" });
    fireEvent.pointerEnter(pin, { pointerType: "mouse" });
    fireEvent.mouseEnter(pin);
    fireEvent.mouseMove(pin);
    expect((await screen.findByText("钉到桌面", { selector: ".k-tip" }, { timeout: 1500 })).textContent).toBe(
      "钉到桌面",
    );
    // 移到相邻的图标，提示跟着换。
    fireEvent.pointerLeave(pin, { pointerType: "mouse" });
    fireEvent.mouseLeave(pin);
    const copy = within(item).getByRole("button", { name: "复制到剪贴板" });
    fireEvent.pointerEnter(copy, { pointerType: "mouse" });
    fireEvent.mouseEnter(copy);
    fireEvent.mouseMove(copy);
    expect(await screen.findByText("复制到剪贴板", { selector: ".k-tip" }, { timeout: 1500 })).toBeTruthy();
  });

  it("每张截图写出时间、尺寸、多久以前与钉住状态", async () => {
    await show([entry("s1", 0, { pinned: true }), entry("s2", 27, { width: 1280, height: 720 })]);
    const time = (minutes: number) =>
      new Date(now - minutes * 60_000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
    expect(within(row(`截图 ${time(0)}`)).getByText("412 × 380").parentElement!.textContent).toBe(
      "412 × 380刚刚已钉住",
    );
    expect(within(row(`截图 ${time(27)}`)).getByText("1280 × 720").parentElement!.textContent).toBe(
      "1280 × 720" + "27 分钟前",
    );
  });

  it("已收藏只看图库此刻的事实：核对不了或已回收的不算", async () => {
    await show([
      entry("s1", 3, { collectionState: "unavailable" }),
      entry("s2", 5, { collectionState: "uncollected" }),
    ]);
    for (const item of screen.getAllByRole("listitem")) {
      expect(within(item).queryByRole("button", { name: "已收藏，再收藏到别处" })).toBeNull();
      expect(within(item).getByRole("button", { name: "收藏到图库" })).toBeTruthy();
    }
  });

  it("收藏到明确选择的图库；已收藏的仍可再收藏到别处", async () => {
    await show([
      entry("s1", 3),
      entry("s2", 5, { collected: [{ libraryId: "另一个图库" } as never], collectionState: "collected" }),
    ]);
    const [first, second] = screen.getAllByRole("listitem");
    expect(within(second).getByRole("button", { name: "已收藏，再收藏到别处" })).toBeTruthy();
    expect(within(first).queryByRole("button", { name: "已收藏，再收藏到别处" })).toBeNull();
    fireEvent.click(within(first).getByRole("button", { name: "收藏到图库" }));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "收藏截图" })).getByRole("button", { name: "确认收藏" }),
      );
    });
    expect(ipc.collect).toHaveBeenCalledWith("s1", { libraryId: "lib-a", folderId: null });
  });

  it("「收藏到…」用截图收藏自己的记忆预填，成功后重读记忆（#149）", async () => {
    saving.refresh.mockClear();
    await show([entry("s1", 3)]);
    fireEvent.click(within(screen.getByRole("listitem")).getByRole("button", { name: "收藏到图库" }));
    const dialog = screen.getByRole("dialog", { name: "收藏截图" });
    expect(JSON.parse(dialog.dataset.initial ?? "null")).toEqual({ libraryId: "B", folderId: null });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "确认收藏" }));
    });
    expect(saving.refresh).toHaveBeenCalledTimes(1);
  });

  it("钉住与删除走各自的入口", async () => {
    await show([entry("s1", 3)]);
    const item = screen.getByRole("listitem");
    await act(async () => {
      fireEvent.click(within(item).getByRole("button", { name: "钉到桌面" }));
    });
    expect(ipc.pin).toHaveBeenCalledWith("s1");
    await act(async () => {
      fireEvent.click(within(item).getByRole("button", { name: "删除这张截图" }));
    });
    expect(ipc.remove).toHaveBeenCalledWith("s1");
  });

  it("删除按钮在行里自成一格，名称为它让位；悬停提示与无障碍名称仍是删除这张截图（#731）", async () => {
    vi.useRealTimers();
    await show([entry("s1", 3)]);
    const item = screen.getByRole("listitem");
    const remove = within(item).getByRole("button", { name: "删除这张截图" });
    // 按钮是行的最后一格，排在文字块之后：Tab 顺序仍是收藏 · 钉住 · 复制 · 删除。
    expect(remove.parentElement).toBe(item);
    expect(item.lastElementChild).toBe(remove);
    expect(remove.previousElementSibling?.className).toBe("capture-history-text");
    expect(remove.className).toBe("k-icon-btn capture-history-delete");
    expect(
      within(item)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["收藏到图库", "钉到桌面", "复制到剪贴板", "删除这张截图"]);
    // 名称是截图行里让位的那一格（.capture-history-item .capture-history-name）。
    const name = item.querySelector(".capture-history-text > .capture-history-name");
    expect(name?.textContent).toMatch(/^截图 /);
    remove.focus();
    expect(document.activeElement).toBe(remove);
    fireEvent.pointerEnter(remove, { pointerType: "mouse" });
    fireEvent.mouseEnter(remove);
    fireEvent.mouseMove(remove);
    expect((await screen.findByText("删除这张截图", { selector: ".k-tip" }, { timeout: 1500 })).textContent).toBe(
      "删除这张截图",
    );
    await act(async () => {
      fireEvent.click(remove);
    });
    expect(ipc.remove).toHaveBeenCalledWith("s1");
    expect(ipc.pin).not.toHaveBeenCalled();
    expect(ipc.copy).not.toHaveBeenCalled();
  });

  it("复制按钮把这张截图复制到剪贴板", async () => {
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(within(screen.getByRole("listitem")).getByRole("button", { name: "复制到剪贴板" }));
    });
    expect(ipc.copy).toHaveBeenCalledWith("s1");
  });

  it("右键条目：与主窗口同样式的菜单——钉住 · 复制 · 收藏到… · ─ · 删除（#106）", async () => {
    await show([entry("s1", 3), entry("s2", 5)]);
    const open = async () => {
      fireEvent.contextMenu(document.querySelector('[data-id="s2"]')!);
      const menu = await screen.findByRole("menu", { name: "截图菜单" });
      return menu;
    };
    const menu = await open();
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent),
    ).toEqual(["钉住", "复制", "收藏到…", "删除"]);
    expect(within(menu).getAllByRole("separator")).toHaveLength(1);
    expect(within(menu).getByRole("menuitem", { name: "删除" }).className).toContain("is-danger");
    for (const [name, call] of [
      ["钉住", ipc.pin],
      ["复制", ipc.copy],
      ["删除", ipc.remove],
    ] as const) {
      await act(async () => {
        fireEvent.click(within(await open()).getByRole("menuitem", { name }));
      });
      expect(call).toHaveBeenCalledWith("s2");
    }
    await act(async () => {
      fireEvent.click(within(await open()).getByRole("menuitem", { name: "收藏到…" }));
    });
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "收藏截图" })).getByRole("button", { name: "确认收藏" }),
      );
    });
    expect(ipc.collect).toHaveBeenCalledWith("s2", { libraryId: "lib-a", folderId: null });
  });

  it("失败写在面板里", async () => {
    ipc.pin.mockRejectedValueOnce({ code: "message", message: "这张截图已删除" });
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "钉到桌面" }));
    });
    expect(screen.getByRole("alert").textContent).toBe("这张截图已删除");
  });
});
