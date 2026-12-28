import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { i18n } from "../i18n/instance";
import { fakeBackend } from "../test/backend";
import { SelectionPanel } from "./SelectionPanel";
import { detail, NO_TAGS, renderPanel } from "./SelectionPanel.note.fixtures";

describe("放弃备注修改", () => {
  it("英文确认框取消后保留未提交的备注，确认后清空，两条路径都不写入", async () => {
    await act(() => i18n.changeLanguage("en"));
    try {
      const backend = fakeBackend.typed({ catalog_image_tags: NO_TAGS, image: detail({}) });
      renderPanel();
      const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Note" });
      box.focus();
      fireEvent.change(box, { target: { value: "Unsubmitted note" } });
      expect(screen.queryByRole("alertdialog")).toBeNull();

      const open = () =>
        fireEvent.click(screen.getByRole("button", { name: "Discard changes" }), {
          detail: 1,
          clientX: 40,
          clientY: 50,
        });
      open();
      const dialog = await screen.findByRole("alertdialog", { name: "Discard changes" });
      expect(within(dialog).getByText("Unsaved changes to this note will be lost.")).toBeTruthy();
      const cancel = within(dialog).getByRole("button", { name: "Cancel" });
      await waitFor(() => expect(document.activeElement).toBe(cancel));
      fireEvent.keyDown(cancel, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(box.value).toBe("Unsubmitted note");
      expect(backend.calls("edit")).toEqual([]);

      open();
      const reopened = await screen.findByRole("alertdialog", { name: "Discard changes" });
      const confirm = within(reopened).getByRole("button", { name: "Discard changes" });
      confirm.focus();
      expect(fireEvent.keyDown(confirm, { key: "Enter", repeat: false })).toBe(true);
      fireEvent.click(confirm, { detail: 0, clientX: 40, clientY: 50 });
      expect(box.value).toBe("");
      expect(backend.calls("edit")).toEqual([]);
    } finally {
      await act(() => i18n.changeLanguage("zh-CN"));
    }
  });

  it("原位短时间连点保留草稿，稍后在同一位置单击可确认", async () => {
    const backend = fakeBackend.typed({ catalog_image_tags: NO_TAGS, image: detail({}) });
    renderPanel();
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "备注" });
    fireEvent.change(box, { target: { value: "Draft" } });
    const clickAt = (button: HTMLElement, time: number) => {
      const event = createEvent.click(button, { detail: 1, clientX: 40, clientY: 50 });
      Object.defineProperty(event, "timeStamp", { value: time });
      fireEvent(button, event);
    };
    clickAt(screen.getByRole("button", { name: "放弃修改" }), 1000);
    const dialog = await screen.findByRole("alertdialog", { name: "放弃修改" });
    const confirm = within(dialog).getByRole("button", { name: "放弃修改" });
    clickAt(confirm, 1100);
    expect(box.value).toBe("Draft");
    clickAt(confirm, 1600);
    expect(box.value).toBe("");
    expect(backend.calls("edit")).toEqual([]);
  });

  it.each([
    ["L1", "other"],
    ["L2", "img"],
  ])("确认框打开时切到 %s/%s，旧确认关闭，草稿仍在原图", async (nextLibrary, nextId) => {
    const errors: unknown[] = [];
    const failure = new Error("write failed");
    const backend = fakeBackend.typed({
      catalog_image_tags: NO_TAGS,
      image: ({ libraryId, imageId }) => ({
        ...detail({}),
        id: imageId,
        originalName: `${libraryId}/${imageId}`,
        note: { manual: "Saved", sources: [] },
      }),
      edit: () => Promise.reject(failure),
    });
    const panel = (libraryId: string, imageId: string) => (
      <SelectionPanel
        libraryId={libraryId}
        selected={new Set([imageId])}
        onClear={() => {}}
        reloadKey={0}
        onError={(error) => errors.push(error)}
      />
    );
    const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "备注" });
    const view = render(panel("L1", "img"));
    await screen.findByRole("heading", { name: "L1/img" });
    fireEvent.change(box(), { target: { value: "Failed draft" } });
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(errors).toEqual([failure]));
    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    const dialog = await screen.findByRole("alertdialog", { name: "放弃修改" });

    view.rerender(panel(nextLibrary, nextId));
    await screen.findByRole("heading", { name: `${nextLibrary}/${nextId}` });
    expect(dialog.isConnected).toBe(false);
    expect(box().value).toBe("Saved");
    view.rerender(panel("L1", "img"));
    await screen.findByRole("heading", { name: "L1/img" });
    expect(box().value).toBe("Failed draft");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(backend.calls("edit")).toHaveLength(1);
  });
});
