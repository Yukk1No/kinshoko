import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import type { SaveDestination } from "../bindings/SaveDestination";
import { acceptSafeMode } from "../state/settings";
import { tipText } from "../test/tip";
import type { CaptureRequest } from "./captureRequest";
import { card, collectReceipt, entry, ipc, now, saving, settle, tile } from "./CaptureHistoryPanel.fixtures";

// 截图收藏（#149）：直存与回执、换位置、收不了时的说明、已收藏的卡片、钉图送来的请求。
vi.mock("../ipc", async () => ({
  ...(await import("./CaptureHistoryPanel.fixtures")).ipcModule,
  safeMode: async () => false,
  onSafeModeSetting: () => () => {},
}));
vi.mock("../library/SaveDestination", async () => (await import("./CaptureHistoryPanel.fixtures")).savingModule);
vi.mock(
  "../library/workspaceDirectoriesMirror",
  async () => (await import("./CaptureHistoryPanel.fixtures")).memoryModule,
);

import { DeskViewGeneration } from "./desktopMirrors";
import { CaptureHistoryPanel } from "./CaptureHistoryPanel";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  saving.reset();
  document.body.removeAttribute("data-dialog-error");
  vi.useRealTimers();
});

async function show(entries: CaptureEntry[], props: Parameters<typeof CaptureHistoryPanel>[0] = {}) {
  ipc.history.mockResolvedValue(entries);
  const view = render(<CaptureHistoryPanel {...props} />);
  await settle();
  return view;
}
const collectButton = (id: string) => within(tile(id)).getByRole("button", { name: /^(收藏|再收藏到…)$/ });
const saveSelected = () =>
  act(async () => {
    fireEvent.click(within(screen.getByRole("toolbar", { name: "已选截图" })).getByRole("button", { name: /^收藏/ }));
  });
/** 提示上的操作按钮；报错的提示对读屏是 aria-hidden（由播报区另读），所以按类名找。 */
const toastAction = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".k-toast-action")].find((b) => b.textContent === label)!;
const toast = (title: string) => screen.findByText(title, { selector: ".k-toast-title" });
const collected = (id: string, extra: Partial<CaptureEntry> = {}) =>
  entry(id, 3, {
    collectionState: "collected",
    collected: [{ libraryId: "B", imageId: `img-${id}` }],
    ...extra,
  });

describe("截图侧栏：收藏", () => {
  it("点“收藏”直存：不开对话框，提示写出实际位置并带“换位置”；换位置的初值是这次的位置", async () => {
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(collectButton("s1"));
    });
    expect(ipc.collect).toHaveBeenCalledWith(["s1"], null, expect.any(String));
    expect(await toast("已收藏到 人物参考 / 未归类")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "换位置" }));
    const dialog = await screen.findByRole("dialog", { name: "换位置" });
    expect(JSON.parse(dialog.dataset.initial!)).toEqual({ libraryId: "B", folderId: null });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "确认" }));
    });
    expect(ipc.move).toHaveBeenCalledWith("place-s1", { libraryId: "A", folderId: "f1" }, expect.any(String));
    expect(await toast("已换到 A / f1")).toBeTruthy();
  });

  it("每次收藏是新的动作：同一张、同一位置再收藏也换新的请求编号", async () => {
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(collectButton("s1"));
    });
    await act(async () => {
      fireEvent.click(collectButton("s1"));
    });
    expect(ipc.collect).toHaveBeenCalledTimes(2);
    expect(ipc.collect.mock.calls[1][2]).not.toBe(ipc.collect.mock.calls[0][2]);
  });

  it("对话框每打开一次是新的动作；同一次里失败后再确认才沿用", async () => {
    ipc.collect.mockRejectedValueOnce({ code: "message", message: "写不进" });
    await show([collected("s1")]);
    const confirm = async () => {
      const dialog = await screen.findByRole("dialog", { name: "收藏截图" });
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "确认" }));
      });
    };
    fireEvent.click(collectButton("s1"));
    await confirm();
    await confirm();
    const [first, retry] = ipc.collect.mock.calls.map((call) => call[2]);
    expect(retry).toBe(first);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "收藏截图" })).toBeNull());
    fireEvent.click(collectButton("s1"));
    await confirm();
    expect(ipc.collect.mock.calls[2][2]).not.toBe(first);
  });

  it("回执带记忆就交给记忆镜像；警告逐条提示", async () => {
    const memory = { ...saving.memory, captureDestination: { libraryId: "A", folderId: null } };
    ipc.collect.mockResolvedValueOnce(
      collectReceipt(["s1"], { memory, warnings: [{ code: "message", message: "缩略图稍后补上" }] }),
    );
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(collectButton("s1"));
    });
    expect(saving.accept).toHaveBeenCalledTimes(1);
    expect(saving.accept).toHaveBeenCalledWith(memory);
    expect(await screen.findByText("缩略图稍后补上")).toBeTruthy();
  });

  it("位置在安全模式下不能说：提示只写“已收藏”，不带“换位置”", async () => {
    ipc.collect.mockResolvedValueOnce(collectReceipt(["s1"], { privateSummary: true }));
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(collectButton("s1"));
    });
    expect(await toast("已收藏")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "换位置" })).toBeNull();
  });

  it("直存整个失败：提示带“重试”，重试沿用同一个请求编号", async () => {
    ipc.collect.mockRejectedValueOnce({ code: "message", message: "写不进" });
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(collectButton("s1"));
    });
    expect(await screen.findByText("写不进")).toBeTruthy();
    await act(async () => {
      fireEvent.click(toastAction("重试"));
    });
    expect(ipc.collect).toHaveBeenCalledTimes(2);
    expect(ipc.collect.mock.calls[1][2]).toBe(ipc.collect.mock.calls[0][2]);
  });

  it("换位置还没做完：提示带“重试”，重试用同一个请求编号取进度", async () => {
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(collectButton("s1"));
    });
    fireEvent.click(await screen.findByRole("button", { name: "换位置" }));
    ipc.move.mockResolvedValueOnce({
      status: "pending",
      requestId: "m",
      reason: { code: "message", message: "还在移" },
    });
    const dialog = await screen.findByRole("dialog", { name: "换位置" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "确认" }));
    });
    expect(await screen.findByText("还在移")).toBeTruthy();
    await act(async () => {
      fireEvent.click(toastAction("重试"));
    });
    expect(ipc.move).toHaveBeenCalledTimes(2);
    expect(ipc.move.mock.calls[1][2]).toBe(ipc.move.mock.calls[0][2]);
  });

  it("这一次收藏已不能换位置：关掉对话框，只留提示", async () => {
    await show([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(collectButton("s1"));
    });
    fireEvent.click(await screen.findByRole("button", { name: "换位置" }));
    ipc.move.mockRejectedValueOnce({ code: "captureMoveConflict" });
    const dialog = await screen.findByRole("dialog", { name: "换位置" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "确认" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "换位置" })).toBeNull());
    expect(document.body.hasAttribute("data-dialog-error")).toBe(false);
    expect(document.querySelector('.k-toast[data-type="error"], [data-type="error"]')).not.toBeNull();
  });

  it("还没有可用的图库：收藏按钮不可用，悬停写出原因", async () => {
    saving.providers = [];
    await show([entry("s1", 3)]);
    const button = collectButton("s1");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(ipc.collect).not.toHaveBeenCalled();
    expect(await tipText(button)).toContain("先打开或新建一个图库");
  });

  it("所在图库暂时用不了：收藏按钮不可用，悬停写出原因", async () => {
    await show([entry("s1", 3, { collectionState: "unavailable" })]);
    const button = collectButton("s1");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(await tipText(button)).toContain("所在图库暂时用不了");
  });

  it("已收藏的卡片：底条是“再收藏到…”，打开对话框；右键菜单能“在图库里查看”", async () => {
    const onOpenReference = vi.fn();
    await show([collected("s1")], { onOpenReference });
    expect(card("s1").getAttribute("aria-label")).toContain("已收藏到「人物参考」");
    fireEvent.click(collectButton("s1"));
    expect(await screen.findByRole("dialog", { name: "收藏截图" })).toBeTruthy();
    expect(ipc.collect).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog", { name: "收藏截图" })).getByRole("button", { name: "确认" }));
    });
    expect(ipc.collect).toHaveBeenCalledWith(["s1"], { libraryId: "A", folderId: "f1" }, expect.any(String));

    fireEvent.contextMenu(card("s1"));
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    expect(within(menu).queryByRole("menuitem", { name: /^收藏$/ })).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "在图库里查看" }));
    expect(onOpenReference).toHaveBeenCalledWith("B", "img-s1");
  });

  it("对话框里一张都没收成：留在对话框里写原因", async () => {
    ipc.collect.mockResolvedValueOnce(
      collectReceipt([], {
        items: [{ status: "failed", captureId: "s1", error: { code: "message", message: "坏了" } }],
      }),
    );
    await show([collected("s1")]);
    fireEvent.click(collectButton("s1"));
    const dialog = await screen.findByRole("dialog", { name: "收藏截图" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "确认" }));
    });
    await waitFor(() => expect(document.body.getAttribute("data-dialog-error")).toContain("坏了"));
    expect(screen.getByRole("dialog", { name: "收藏截图" })).toBeTruthy();
  });

  it.each(["操作条", "右键收藏", "收藏到…"])("%s：等待回执时又选了两张，只有本批成功的退出选择", async (via) => {
    const pending = Promise.withResolvers<ReturnType<typeof collectReceipt>>();
    ipc.collect.mockReturnValueOnce(pending.promise);
    await show([entry("a", 1), entry("b", 2), entry("c", 3), entry("d", 4)]);
    fireEvent.click(card("a"), { ctrlKey: true });
    fireEvent.click(card("b"));
    if (via === "操作条") {
      fireEvent.click(within(screen.getByRole("toolbar", { name: "已选截图" })).getByRole("button", { name: /^收藏/ }));
    } else {
      fireEvent.contextMenu(card("a"));
      const menu = await screen.findByRole("menu", { name: "截图菜单" });
      const name = via === "右键收藏" ? "收藏（2 张）" : "收藏到…";
      fireEvent.click(within(menu).getByRole("menuitem", { name }));
      if (via === "收藏到…") fireEvent.click(await screen.findByRole("button", { name: "确认" }));
    }
    const destination = via === "收藏到…" ? { libraryId: "A", folderId: "f1" } : null;
    expect(ipc.collect).toHaveBeenCalledWith(["a", "b"], destination, expect.any(String));
    fireEvent.click(card("c"));
    fireEvent.click(card("d"));
    await act(async () => {
      pending.resolve(
        collectReceipt(["a"], {
          ...(destination && { destination, placeLabelParts: { library: "配色", folders: ["背景"] } }),
          items: [
            ...collectReceipt(["a"]).items,
            { status: "failed", captureId: "b", error: { code: "message", message: "写不进" } },
          ],
        }),
      );
    });
    const front = document.querySelector(".k-toast[data-front]");
    const announcement = await screen.findByRole("alert");
    for (const result of [front, announcement]) {
      expect(result?.textContent).toContain("已收藏 1 张，1 张没存下");
      expect(result?.textContent).toContain("写不进");
      expect(result?.textContent).toContain(destination ? "配色 / 背景" : "人物参考 / 未归类");
    }
    expect(announcement.getAttribute("aria-atomic")).toBe("true");
    expect(document.querySelectorAll(".k-toast")).toHaveLength(1);
    expect(tile("a").dataset.selected).toBeUndefined();
    for (const id of ["b", "c", "d"]) expect(tile(id).dataset.selected).toBe("true");
  });

  it("成批收藏部分失败：只保留没存下的选择，受保护的位置不显示也不播报", async () => {
    ipc.collect.mockResolvedValueOnce(
      collectReceipt(["s1"], {
        privateSummary: true,
        items: [
          { status: "protected", captureId: "s1", placementId: null },
          { status: "failed", captureId: "s2", error: { code: "message", message: "坏了" } },
        ],
      }),
    );
    await show([entry("s1", 1), entry("s2", 2)]);
    card("s1").focus();
    fireEvent.keyDown(card("s1"), { key: "a", ctrlKey: true });
    await saveSelected();
    expect(ipc.collect).toHaveBeenCalledWith(["s1", "s2"], null, expect.any(String));
    for (const result of [document.querySelector(".k-toast[data-front]"), await screen.findByRole("alert")]) {
      expect(result?.textContent).toContain("坏了");
      expect(result?.textContent).not.toContain("人物参考");
    }
    await waitFor(() => expect(tile("s1").dataset.selected).toBeUndefined());
    expect(tile("s2").dataset.selected).toBe("true");
  });

  const partialReceipt = (saved: string, captureId: string, library: string) =>
    collectReceipt([saved], {
      placeLabelParts: { library, folders: ["背景"] },
      items: [
        ...collectReceipt([saved]).items,
        { status: "failed", captureId, error: { code: "message", message: "写不进" } },
      ],
    });

  it.each(["提示出现后", "等待回执时"])("%s开启安全模式，画面和读屏都只保留张数和原因", async (when) => {
    const pending = Promise.withResolvers<ReturnType<typeof collectReceipt>>();
    ipc.collect.mockReturnValueOnce(pending.promise);
    ipc.history.mockResolvedValue([entry("a", 1), entry("b", 2)]);
    const panel = (generation: number | null) => (
      <DeskViewGeneration value={generation}>
        <CaptureHistoryPanel />
      </DeskViewGeneration>
    );
    const view = render(panel(0));
    await settle();
    fireEvent.keyDown(card("a"), { key: "a", ctrlKey: true });
    await saveSelected();
    const finish = () => act(async () => pending.resolve(partialReceipt("a", "b", "私人图库")));
    const check = () => {
      for (const result of [document.querySelector(".k-toast[data-front]"), screen.getByRole("alert")]) {
        expect(result?.textContent).toContain("已收藏 1 张，1 张没存下");
        expect(result?.textContent).toContain("写不进");
        expect(result?.textContent).not.toMatch(/私人图库|背景/);
      }
    };
    if (when === "提示出现后") {
      await finish();
      expect((await screen.findByRole("alert")).textContent).toContain("私人图库 / 背景");
    }
    view.rerender(panel(null));
    if (when === "提示出现后") check();
    act(() => acceptSafeMode(true));
    view.rerender(panel(1));
    if (when === "等待回执时") await finish();
    await screen.findByRole("alert");
    check();
  });

  it("另一张卡先收藏成功，迟到的失败仍能用原请求重试", async () => {
    const first = Promise.withResolvers<ReturnType<typeof collectReceipt>>();
    ipc.collect.mockReturnValueOnce(first.promise);
    await show([entry("a", 1), entry("b", 2)]);
    fireEvent.click(collectButton("a"));
    const requestId = ipc.collect.mock.calls[0][2];
    fireEvent.click(collectButton("b"));
    await toast("已收藏到 人物参考 / 未归类");
    await act(async () => first.reject({ code: "message", message: "第一张写不进" }));
    expect(document.querySelector(".k-toast[data-front]")?.textContent).toContain("第一张写不进");
    await act(async () => toastAction("重试").click());
    expect(ipc.collect).toHaveBeenLastCalledWith(["a"], null, requestId);
  });

  it("两组独立选图乱序返回，各自保留失败提示和没存下的选择", async () => {
    const pending = Promise.withResolvers<ReturnType<typeof collectReceipt>>();
    ipc.collect.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(partialReceipt("c", "d", "第二批"));
    await show([entry("a", 1), entry("b", 2), entry("c", 3), entry("d", 4)]);
    fireEvent.click(card("a"), { ctrlKey: true });
    fireEvent.click(card("b"));
    await saveSelected();
    fireEvent.keyDown(card("b"), { key: "Escape" });
    fireEvent.click(card("c"), { ctrlKey: true });
    fireEvent.click(card("d"));
    await saveSelected();
    fireEvent.click(card("a"));
    fireEvent.click(card("b"));
    await act(async () => pending.resolve(partialReceipt("a", "b", "第一批")));
    const alerts = screen.getAllByRole("alert").map((alert) => alert.textContent);
    expect(alerts).toEqual(
      expect.arrayContaining([expect.stringContaining("第一批"), expect.stringContaining("第二批")]),
    );
    for (const id of ["a", "c"]) expect(tile(id).dataset.selected).toBeUndefined();
    for (const id of ["b", "d"]) expect(tile(id).dataset.selected).toBe("true");
  });

  it.each(["另一张", "同一张"])("%s先返回失败，迟到的补存成功只收起原来的部分失败提示", async (which) => {
    const pending = Promise.withResolvers<ReturnType<typeof collectReceipt>>();
    ipc.collect
      .mockResolvedValueOnce(partialReceipt("a", "b", "图库"))
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce({ code: "message", message: "新请求失败" });
    await show([entry("a", 1), entry("b", 2)]);
    fireEvent.keyDown(card("a"), { key: "a", ctrlKey: true });
    await saveSelected();
    const partial = await toast("已收藏 1 张，1 张没存下");
    await saveSelected();
    fireEvent.keyDown(card("b"), { key: "Escape" });
    const next = which === "另一张" ? "a" : "b";
    await act(async () => {
      fireEvent.click(collectButton(next));
    });
    expect(ipc.collect.mock.calls.map(([ids]) => ids)).toEqual([["a", "b"], ["b"], [next]]);
    await act(async () => pending.resolve(collectReceipt(["b"])));
    await waitFor(() => expect(partial.isConnected).toBe(false));
    expect(screen.getByRole("alert").textContent).toContain("新请求失败");
    expect(toastAction("重试")).toBeTruthy();
    if (which === "同一张") expect(document.querySelector(".k-toast[data-front]")?.textContent).toContain("新请求失败");
  });

  it.each([
    ["不同图库", { libraryId: "B", folderId: "f1" }],
    ["同一图库的不同文件夹", { libraryId: "A", folderId: "f2" }],
  ] as const)("直存途中改记位置（%s），新位置先存好，原位置的部分失败仍要提示", async (_, original) => {
    const pending = Promise.withResolvers<void>();
    const target = { libraryId: "A", folderId: "f1" };
    // 模拟后端在每次直存开始时固定位置，前端的记忆镜像还没刷新。
    let remembered: SaveDestination = original;
    const saved = (ids: string[]) =>
      collectReceipt(ids, {
        destination: remembered,
        placeLabelParts: { library: "新图库", folders: ["配色"] },
      });
    ipc.collect
      .mockImplementationOnce(async () => {
        const destination = remembered;
        await pending.promise;
        return { ...partialReceipt("a", "b", "原图库"), destination };
      })
      .mockImplementationOnce(async (ids, destination) => {
        if (!destination) throw new Error("Expected an explicit destination");
        remembered = destination;
        return { ...saved(ids), memory: { ...saving.memory, captureDestination: remembered } };
      })
      .mockImplementationOnce(async (ids) => saved(ids));

    await show([entry("a", 1), entry("b", 2), collected("c")]);
    const savePair = async () => {
      fireEvent.click(card("a"), { ctrlKey: true });
      fireEvent.click(card("b"));
      await saveSelected();
    };
    await savePair();
    fireEvent.keyDown(card("a"), { key: "Escape" });
    fireEvent.click(collectButton("c"));
    const dialog = await screen.findByRole("dialog", { name: "收藏截图" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "确认" }));
    });
    expect(saving.accept).toHaveBeenCalledWith(expect.objectContaining({ captureDestination: target }));
    await savePair();
    expect(ipc.collect.mock.calls.map(([ids, destination]) => [ids, destination])).toEqual([
      [["a", "b"], null],
      [["c"], target],
      [["a", "b"], null],
    ]);
    expect(tile("b").dataset.selected).toBeUndefined();
    expect(document.querySelector(".k-toast[data-front]")?.textContent).toContain("新图库 / 配色");
    await act(async () => pending.resolve());
    expect(document.querySelector(".k-toast[data-front]")?.textContent).toContain("已收藏 1 张，1 张没存下");
    expect(screen.getByRole("alert").textContent).toContain("原图库 / 背景");
  });

  it("直存与收藏到的实际目标相同，先返回的成功不会被迟到的部分失败覆盖", async () => {
    const pending = Promise.withResolvers<ReturnType<typeof collectReceipt>>();
    const destination = { libraryId: "A", folderId: "f1" };
    ipc.collect.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(collectReceipt(["a", "b"], { destination }));
    await show([entry("a", 1), entry("b", 2)]);
    fireEvent.keyDown(card("a"), { key: "a", ctrlKey: true });
    await saveSelected();
    fireEvent.contextMenu(card("a"));
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "收藏到…" }));
    const confirm = await screen.findByRole("button", { name: "确认" });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(ipc.collect).toHaveBeenLastCalledWith(["a", "b"], destination, expect.any(String));
    await act(async () => pending.resolve({ ...partialReceipt("a", "b", "原图库"), destination }));
    expect(document.querySelector(".k-toast[data-front]")?.textContent).toContain("已收藏 2 张");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("同一组选图连续收藏，先返回的新批次决定提示和选择，旧回执不能覆盖", async () => {
    const first = Promise.withResolvers<ReturnType<typeof collectReceipt>>();
    ipc.collect.mockReturnValueOnce(first.promise).mockResolvedValueOnce(partialReceipt("b", "a", "新图库"));
    await show([entry("a", 1), entry("b", 2)]);
    fireEvent.keyDown(card("a"), { key: "a", ctrlKey: true });
    await saveSelected();
    await saveSelected();
    expect((await screen.findByRole("alert")).textContent).toContain("新图库");
    await act(async () => first.resolve(partialReceipt("a", "b", "旧图库")));
    expect(document.querySelector(".k-toast[data-front]")?.textContent).toContain("新图库");
    expect(screen.getByRole("alert").textContent).toContain("新图库");
    expect(document.body.textContent).not.toContain("旧图库");
    expect(tile("a").dataset.selected).toBe("true");
    expect(tile("b").dataset.selected).toBeUndefined();
  });

  it("第二批整批失败时，旧回执不能盖住重试提示或改动选择", async () => {
    const first = Promise.withResolvers<ReturnType<typeof collectReceipt>>();
    ipc.collect.mockReturnValueOnce(first.promise).mockRejectedValueOnce({ code: "message", message: "第二批失败" });
    await show([entry("a", 1), entry("b", 2)]);
    fireEvent.keyDown(card("a"), { key: "a", ctrlKey: true });
    await saveSelected();
    await saveSelected();
    expect((await screen.findByRole("alert")).textContent).toContain("第二批失败");
    await act(async () => first.resolve(partialReceipt("a", "b", "旧图库")));
    expect(document.querySelector(".k-toast[data-front]")?.textContent).toContain("第二批失败");
    expect(toastAction("重试")).toBeTruthy();
    expect(tile("a").dataset.selected).toBe("true");
    expect(tile("b").dataset.selected).toBe("true");
  });

  it("只补存没存下的截图，同一位置全部补完才收起本批提示，别的警告仍留着", async () => {
    ipc.collect.mockResolvedValueOnce(
      collectReceipt(["s1"], {
        items: [
          ...collectReceipt(["s1"]).items,
          { status: "failed", captureId: "s2", error: { code: "message", message: "写不进" } },
          { status: "skipped", captureId: "s3" },
        ],
        warnings: [{ code: "message", message: "缩略图稍后补上" }],
      }),
    );
    await show([entry("s1", 1), entry("s2", 2), entry("s3", 3)]);
    fireEvent.keyDown(card("s1"), { key: "a", ctrlKey: true });
    await saveSelected();
    const partial = await toast("已收藏 1 张，2 张没存下");
    // 先把第二张另存到别的文件夹，再补上原目标的第三张。
    fireEvent.click(card("s3"));
    ipc.collect.mockResolvedValueOnce(collectReceipt(["s2"], { destination: { libraryId: "B", folderId: "other" } }));
    await saveSelected();
    fireEvent.click(card("s3"), { ctrlKey: true });
    await saveSelected();
    expect(partial.isConnected).toBe(true);
    fireEvent.click(card("s2"), { ctrlKey: true });
    await saveSelected();
    expect(ipc.collect.mock.calls.map(([ids]) => ids)).toEqual([["s1", "s2", "s3"], ["s2"], ["s3"], ["s2"]]);
    await waitFor(() => expect(partial.isConnected).toBe(false));
    expect(screen.getByRole("alert").textContent).toContain("缩略图稍后补上");
  });

  it("切走再回到截图，同一位置补完第一批后仍能读到第二批的失败", async () => {
    const view = await show([entry("s1", 1), entry("s2", 2), entry("s3", 3), entry("s4", 4)]);
    for (const [saved, captureId, message] of [
      ["s1", "s2", "第一批失败"],
      ["s3", "s4", "第二批失败"],
    ]) {
      ipc.collect.mockResolvedValueOnce(
        collectReceipt([saved], {
          items: [
            ...collectReceipt([saved]).items,
            { status: "failed", captureId, error: { code: "message", message } },
          ],
        }),
      );
      fireEvent.click(card(saved), { ctrlKey: true });
      fireEvent.click(card(captureId));
      await saveSelected();
      fireEvent.keyDown(card(captureId), { key: "Escape" });
    }
    view.rerender(<></>);
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    view.rerender(<CaptureHistoryPanel />);
    await settle();
    await act(async () => {
      fireEvent.click(collectButton("s2"));
    });
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert").textContent).toContain("第二批失败");
  });

  it("连点同一条重试只提交一次，部分失败只显示和播报一条结果", async () => {
    ipc.collect.mockRejectedValueOnce({ code: "message", message: "写不进" });
    await show([entry("s1", 1), entry("s2", 2)]);
    fireEvent.keyDown(card("s1"), { key: "a", ctrlKey: true });
    await saveSelected();
    const retry = toastAction("重试");
    const requestId = ipc.collect.mock.calls[0][2];
    const receipt = collectReceipt(["s1"], {
      requestId,
      items: [
        ...collectReceipt(["s1"]).items,
        { status: "failed", captureId: "s2", error: { code: "message", message: "写不进" } },
      ],
    });
    const pending = Promise.withResolvers<typeof receipt>();
    ipc.collect.mockReturnValueOnce(pending.promise);
    await screen.findByRole("alert");
    await act(async () => {
      retry.click();
      retry.click();
    });
    expect(ipc.collect).toHaveBeenCalledTimes(2);
    expect(ipc.collect).toHaveBeenLastCalledWith(["s1", "s2"], null, requestId);
    await waitFor(() => expect(document.querySelectorAll(".k-toast")).toHaveLength(0));
    await act(async () => pending.resolve(receipt));
    expect(await toast("已收藏 1 张，1 张没存下")).toBeTruthy();
    expect(document.querySelectorAll(".k-toast")).toHaveLength(1);
    expect((await screen.findByRole("alert")).textContent).toContain("已收藏 1 张，1 张没存下");
    expect(tile("s2").dataset.selected).toBe("true");
    await saveSelected();
    expect(ipc.collect).toHaveBeenLastCalledWith(["s2"], null, expect.any(String));
  });

  it("成批直存失败后点“重试”：重试的结果也更新选中（成功的退出选择）", async () => {
    ipc.collect.mockRejectedValueOnce({ code: "message", message: "写不进" });
    ipc.collect.mockResolvedValueOnce(
      collectReceipt(["s1"], {
        items: [
          ...collectReceipt(["s1"]).items,
          { status: "failed", captureId: "s2", error: { code: "message", message: "坏了" } },
          { status: "skipped", captureId: "s3" },
        ],
      }),
    );
    await show([entry("s1", 1), entry("s2", 2), entry("s3", 3)]);
    card("s1").focus();
    fireEvent.keyDown(card("s1"), { key: "a", ctrlKey: true });
    await saveSelected();
    expect(await screen.findByText("写不进")).toBeTruthy();
    expect(tile("s1").dataset.selected).toBe("true");
    fireEvent.click(card("s3"));
    await act(async () => {
      toastAction("重试").click();
    });
    await waitFor(() => expect(tile("s1").dataset.selected).toBeUndefined());
    expect(tile("s2").dataset.selected).toBe("true");
    expect(await toast("已收藏 1 张，2 张没存下")).toBeTruthy();
    // 跳过的截图在重试前已取消选中，不再选回来。
    expect(tile("s3").dataset.selected).toBeUndefined();
  });
});

describe("截图侧栏：钉图送来的请求", () => {
  it("collect：打开收藏对话框，处理后回报序号；确认后照常读回执（记忆、提示）", async () => {
    const onRequestHandled = vi.fn();
    const request: CaptureRequest = { kind: "collect", id: "s1", seq: 4 };
    const memory = { ...saving.memory, captureDestination: { libraryId: "A", folderId: "f1" } };
    ipc.collect.mockResolvedValueOnce(collectReceipt(["s1"], { memory }));
    await show([entry("s1", 3)], { request, onRequestHandled });
    const dialog = await screen.findByRole("dialog", { name: "收藏截图" });
    expect(onRequestHandled).toHaveBeenCalledWith(4);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "确认" }));
    });
    expect(saving.accept).toHaveBeenCalledTimes(1);
    expect(await toast("已收藏到 人物参考 / 未归类")).toBeTruthy();
  });

  it("reveal：聚焦那一张并闪一下；同一个序号只处理一次", async () => {
    const onRequestHandled = vi.fn();
    const request: CaptureRequest = { kind: "reveal", id: "s2", seq: 7 };
    const view = await show([entry("s1", 1), entry("s2", 2)], { request, onRequestHandled });
    await waitFor(() => expect(document.activeElement).toBe(card("s2")));
    expect(tile("s2").dataset.flash).toBe("true");
    expect(onRequestHandled).toHaveBeenCalledWith(7);
    view.rerender(<CaptureHistoryPanel request={{ ...request }} onRequestHandled={onRequestHandled} />);
    await settle();
    expect(onRequestHandled).toHaveBeenCalledTimes(1);
  });

  it("reveal 一张已不在的截图：轻提示“找不到这张截图”", async () => {
    const onRequestHandled = vi.fn();
    await show([entry("s1", 1)], { request: { kind: "reveal", id: "gone", seq: 1 }, onRequestHandled });
    expect(await toast("找不到这张截图")).toBeTruthy();
    expect(onRequestHandled).toHaveBeenCalledWith(1);
  });
});
