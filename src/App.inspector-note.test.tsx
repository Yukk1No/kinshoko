import { act, createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { describe, expect, it } from "vitest";
import type { ImageDetail } from "./bindings/ImageDetail";
import { card, panel, shows, source, start, status, tile } from "./App.inspector.fixtures";
import { status as subscriptionStatus } from "./subscriptions/subscriptions.fixtures";
import "./test/subscriptionsPage";

/** 在第 `at` 毫秒点一下。双击按事件自带的时刻判断，用例写定它，两次点击之间等多久都不影响。 */
function clickAt(target: HTMLElement, at: number, init: MouseEventInit) {
  const event = createEvent.click(target, init);
  Object.defineProperty(event, "timeStamp", { value: at });
  fireEvent(target, event);
}

function image(libraryId: string, id: string, manual: string): ImageDetail {
  return {
    id,
    originalName: `${libraryId}/${id}`,
    width: 1,
    height: 1,
    collectedAt: 1000,
    sourceLinks: [],
    folders: [],
    note: { manual, sources: [] },
    deletedAt: null,
    versions: { previous: null, newer: [] },
    taggingFailure: null,
    rating: { imageId: id, suggested: null, manual: null, effective: null },
  };
}

describe("图库详情备注卸载后恢复", () => {
  it("切到订阅后写入失败，回图库仍可在原库同文重试", async () => {
    let fail!: (error: unknown) => void;
    const firstWrite = new Promise<never>((_, reject) => {
      fail = reject;
    });
    const calls: Array<[string, string[], string]> = [];
    let savedA = "原备注";
    await start({
      workspace_browse: () => ({
        cards: [card("a1", source("L1", "i1")), card("b1", source("L2", "i1"))],
        total: 2,
        nextCursor: null,
        status,
      }),
      image: ({ libraryId, imageId }) => image(libraryId, imageId, libraryId === "L1" ? savedA : "另一图库的备注"),
      edit: ({ libraryId, ids, edits: [edit] }) => {
        if (edit.kind !== "setNote") throw new Error("Expected a note write");
        calls.push([libraryId, ids, edit.text]);
        if (calls.length === 1) return firstWrite;
        savedA = edit.text;
        return [image(libraryId, ids[0], savedA)];
      },
    });
    await act(() => emit("subscription-status", subscriptionStatus()));
    const note = () => within(panel()!).getByRole<HTMLTextAreaElement>("textbox", { name: "备注" });
    fireEvent.click(tile("a1"));
    await shows("L1/i1");
    const oldPanel = panel()!;
    fireEvent.change(note(), { target: { value: "慢保存的草稿" } });
    fireEvent.keyDown(note(), { key: "Enter", ctrlKey: true });

    fireEvent.click(await screen.findByRole("button", { name: "订阅" }));
    await screen.findByRole("main", { name: "订阅" });
    await waitFor(() => expect(oldPanel.isConnected).toBe(false));
    expect(screen.queryByDisplayValue("慢保存的草稿")).toBeNull();
    await act(async () => fail({ code: "message", message: "写入失败" }));
    await screen.findByText("写入失败");

    fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
    await waitFor(() => expect(screen.queryByRole("main", { name: "订阅" })).toBeNull());
    fireEvent.click(tile("b1"));
    await shows("L2/i1");
    expect(note().value).toBe("另一图库的备注");
    fireEvent.click(tile("a1"));
    await shows("L1/i1");
    expect(note().value).toBe("慢保存的草稿");
    expect(calls).toEqual([["L1", ["i1"], "慢保存的草稿"]]);
    fireEvent.click(within(panel()!).getByRole("button", { name: "保存备注" }));
    await waitFor(() => expect(within(panel()!).queryByRole("button", { name: "保存备注" })).toBeNull());
    expect(calls).toEqual([
      ["L1", ["i1"], "慢保存的草稿"],
      ["L1", ["i1"], "慢保存的草稿"],
    ]);

    savedA = "重新读取的原备注";
    fireEvent.click(tile("b1"));
    await shows("L2/i1");
    fireEvent.click(tile("a1"));
    await shows("L1/i1");
    expect(note().value).toBe("重新读取的原备注");
  });

  it("跨图库多选卸载备注后，失败会提示，回到原图须确认才放弃草稿", async () => {
    let fail!: (error: unknown) => void;
    const write = new Promise<never>((_, reject) => {
      fail = reject;
    });
    const targets: Array<[string, string[]]> = [];
    await start({
      edit: ({ libraryId, ids }) => {
        targets.push([libraryId, ids]);
        return write;
      },
    });
    const note = () => within(panel()!).getByRole<HTMLTextAreaElement>("textbox", { name: "备注" });
    fireEvent.click(tile("a1"));
    await shows("L1/i1");
    fireEvent.change(note(), { target: { value: "草稿" } });
    fireEvent.click(tile("b1"), { ctrlKey: true });
    await waitFor(() => expect(panel()!.querySelector("textarea")).toBeNull());
    expect(targets).toEqual([["L1", ["i1"]]]);

    await act(async () => fail({ code: "message", message: "写入失败" }));
    await screen.findByText("写入失败");
    fireEvent.click(tile("b1"), { ctrlKey: true });
    await shows("L1/i1");
    expect(note().value).toBe("草稿");
    const editedNote = note();
    const openDiscard = (at: number) => {
      const button = within(panel()!).getByRole("button", { name: "放弃修改" });
      fireEvent.blur(note(), { relatedTarget: button });
      clickAt(button, at, { detail: 1, clientX: 320, clientY: 240 });
    };
    openDiscard(1000);
    expect(editedNote.value).toBe("草稿");
    const dialog = await screen.findByRole("alertdialog", { name: "放弃修改" });
    const cancel = within(dialog).getByRole("button", { name: "取消" });
    const confirm = within(dialog).getByRole("button", { name: "放弃修改" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(fireEvent.keyDown(cancel, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(confirm, { key: "Enter", repeat: true })).toBe(false);
    clickAt(confirm, 1200, { detail: 1, clientX: 320, clientY: 240 });
    clickAt(confirm, 1300, { detail: 2, clientX: 321, clientY: 240 });
    expect(editedNote.value).toBe("草稿");
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(note().value).toBe("草稿");
    expect(targets).toEqual([["L1", ["i1"]]]);

    openDiscard(5000);
    const reopened = await screen.findByRole("alertdialog", { name: "放弃修改" });
    // 间隔仍在双击时限内，但点在别处：不算双击，照常放弃。
    clickAt(within(reopened).getByRole("button", { name: "放弃修改" }), 5200, {
      detail: 1,
      clientX: 360,
      clientY: 280,
    });
    expect(editedNote.value).toBe("");
    fireEvent.click(tile("b1"));
    await shows("L2/j1");
    fireEvent.click(tile("a1"));
    await shows("L1/i1");
    expect(note().value).toBe("");
    expect(targets).toEqual([["L1", ["i1"]]]);
  });

  it("详情重新挂载后，原图慢保存完成时不会短暂换回旧备注", async () => {
    let finish!: (result: ImageDetail[]) => void;
    const write = new Promise<ImageDetail[]>((resolve) => {
      finish = resolve;
    });
    let laterRead = false;
    const old = image("L1", "i1", "Original");
    const heldRead = new Promise<ImageDetail>(() => {});
    await start({ edit: () => write, image: () => (laterRead ? heldRead : { ...old }) });
    const note = () => within(panel()!).getByRole<HTMLTextAreaElement>("textbox", { name: "备注" });
    fireEvent.click(tile("a1"));
    await shows("L1/i1");
    fireEvent.change(note(), { target: { value: "Draft" } });
    fireEvent.click(tile("b1"), { ctrlKey: true });
    await waitFor(() => expect(panel()!.querySelector("textarea")).toBeNull());
    fireEvent.click(tile("b1"), { ctrlKey: true });
    await shows("L1/i1");
    expect(note().value).toBe("Draft");

    laterRead = true;
    await act(async () => finish([{ ...old, note: { ...old.note, manual: "Draft" } }]));
    expect(note().value).toBe("Draft");
    expect(within(panel()!).queryByRole("button", { name: "保存备注" })).toBeNull();
  });
});
