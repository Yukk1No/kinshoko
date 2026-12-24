import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { ImageEdit } from "../bindings/ImageEdit";
import { fakeBackend } from "../test/backend";
import { chooseValue } from "../test/select";
import { SelectionPanel } from "./SelectionPanel";
import { deferred, detail, NO_TAGS, renderPanel } from "./SelectionPanel.note.fixtures";

function heldNotes(read: (image: ImageDetail) => ImageDetail | Promise<ImageDetail> = (image) => image) {
  const store = new Map<string, ImageDetail>(
    ["A", "B"].map((id) => [
      id,
      { ...detail({}), id, originalName: `${id}.png`, note: { manual: `${id} original`, sources: [] } },
    ]),
  );
  const pending: Array<{ id: string; edit: ImageEdit; finish: (error?: Error) => Promise<void> }> = [];
  const errors: unknown[] = [];
  fakeBackend.typed({
    catalog_image_tags: NO_TAGS,
    image: ({ imageId }) => read(store.get(imageId)!),
    edit: ({ ids, edits }) => {
      const [id] = ids;
      const [edit] = edits;
      const gate = deferred<ImageDetail[]>();
      pending.push({
        id,
        edit,
        finish: (error) =>
          act(async () => {
            if (error) {
              gate.reject(error);
              return;
            }
            const before = store.get(id)!;
            const after = { ...before, note: { ...before.note, manual: edit.kind === "setNote" ? edit.text : null } };
            store.set(id, after);
            gate.resolve([after]);
          }),
      });
      return gate.promise;
    },
  });
  const panel = (id: string, safeMode = false) => (
    <SelectionPanel
      libraryId="L1"
      selected={new Set([id])}
      onClear={() => {}}
      reloadKey={0}
      onError={(e) => errors.push(e)}
      safeMode={safeMode}
    />
  );
  const view = render(panel("A"));
  const select = async (id: string) => {
    view.rerender(panel(id));
    await screen.findByRole("heading", { name: `${id}.png` });
  };
  const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "备注" });
  return { pending, errors, store, select, box, setSafe: (safe: boolean) => view.rerender(panel("A", safe)) };
}

describe("图库详情备注的保存时序", () => {
  it("A→B→A，B 已显示而 A 的保存还在路上时，A 仍显示自己的草稿", async () => {
    const { pending, select, box } = heldNotes();
    await screen.findByRole("heading", { name: "A.png" });
    fireEvent.change(box(), { target: { value: "A draft" } });

    await select("B");
    expect(box().value).toBe("B original");
    expect(pending.map(({ id }) => id)).toEqual(["A"]);
    await select("A");
    expect(box().value).toBe("A draft");

    await pending[0].finish();
    expect(box().value).toBe("A draft");
    expect(pending).toHaveLength(1);
  });

  it("离开 A 后保存失败，切回可用原文重试，切换详情不会自动反复请求", async () => {
    const { pending, errors, select, box, store } = heldNotes();
    const failure = new Error("write failed");
    await screen.findByRole("heading", { name: "A.png" });
    fireEvent.change(box(), { target: { value: "A draft" } });
    await select("B");
    await pending[0].finish(failure);
    expect(errors).toEqual([failure]);

    await select("A");
    expect(box().value).toBe("A draft");
    await select("B");
    expect(pending).toHaveLength(1);
    await select("A");
    fireEvent.click(screen.getByRole("button", { name: "保存备注" }));
    expect(pending).toHaveLength(2);
    await pending[1].finish();
    expect(store.get("A")?.note.manual).toBe("A draft");
  });

  it("旧保存未完成时改回原文，第二次提交会按顺序把原文写回", async () => {
    const { pending, box, store } = heldNotes();
    await screen.findByRole("heading", { name: "A.png" });
    fireEvent.change(box(), { target: { value: "temporary" } });
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    fireEvent.change(box(), { target: { value: "A original" } });
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    expect(pending).toHaveLength(1);

    await pending[0].finish();
    expect(box().value).toBe("A original");
    expect(pending.map(({ edit }) => edit)).toEqual([
      { kind: "setNote", text: "temporary" },
      { kind: "setNote", text: "A original" },
    ]);
    await pending[1].finish();
    expect(store.get("A")?.note.manual).toBe("A original");
  });

  it("慢保存期间重复点保存只发一次，改回来源要等旧保存完成再写", async () => {
    const { pending, box, store } = heldNotes();
    await screen.findByRole("heading", { name: "A.png" });
    fireEvent.change(box(), { target: { value: "first" } });
    const save = screen.getByRole("button", { name: "保存备注" });
    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.click(screen.getByRole("button", { name: "改回来源备注" }));
    expect(pending.map(({ edit }) => edit)).toEqual([{ kind: "setNote", text: "first" }]);

    await pending[0].finish();
    expect(pending.map(({ edit }) => edit)).toEqual([{ kind: "setNote", text: "first" }, { kind: "revertNote" }]);
    await pending[1].finish();
    expect(store.get("A")?.note.manual).toBeNull();
    expect(box().value).toBe("");
  });

  it("还没提交时改回原文，不写入备注", async () => {
    const { pending, box, select } = heldNotes();
    await screen.findByRole("heading", { name: "A.png" });
    fireEvent.change(box(), { target: { value: "temporary" } });
    fireEvent.change(box(), { target: { value: "A original" } });
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    fireEvent.blur(box());
    await select("B");
    expect(pending).toEqual([]);
  });

  it("切回 A 后，保存之前开始的读取晚到也不会冲掉保存结果", async () => {
    const late = deferred<ImageDetail>();
    let readsOfA = 0;
    const { pending, box, select, store } = heldNotes((image) =>
      image.id === "A" && ++readsOfA === 2 ? late.promise : image,
    );
    await screen.findByRole("heading", { name: "A.png" });
    fireEvent.change(box(), { target: { value: "A draft" } });
    await select("B");
    const old = store.get("A")!;
    const returning = select("A");
    await waitFor(() => expect(readsOfA).toBe(2));
    await pending[0].finish();
    await returning;
    expect(box().value).toBe("A draft");
    await act(async () => late.resolve(old));
    expect(box().value).toBe("A draft");
    expect(pending).toHaveLength(1);
  });

  it("先写入分级、后保存备注时，迟到的分级响应不会把已保存的备注改回原文", async () => {
    const old = detail({ suggested: null, effective: "general" });
    const lateRating = deferred<ImageDetail[]>();
    let current = old;
    fakeBackend.typed({
      catalog_image_tags: NO_TAGS,
      image: () => current,
      edit: ({ edits: [edit] }) => {
        if (edit.kind === "setRating") {
          current = { ...current, rating: { ...current.rating, manual: edit.rating, effective: edit.rating } };
          return lateRating.promise;
        }
        if (edit.kind !== "setNote") throw new Error("Unexpected edit");
        current = { ...current, note: { ...current.note, manual: edit.text } };
        return [current];
      },
    });
    renderPanel();
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "备注" });
    await chooseValue(screen.getByRole("combobox", { name: "内容分级" }), "sensitive");
    const ratingReply = current;
    fireEvent.change(box, { target: { value: "Saved" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("button", { name: "保存备注" })).toBeNull());

    await act(async () => lateRating.resolve([ratingReply]));
    expect(box.value).toBe("Saved");
    expect(screen.getByRole("combobox", { name: "内容分级" }).getAttribute("data-value")).toBe("sensitive");
  });

  it("安全模式切换时即刻隐藏旧备注，旧保存回包也不会让它重新出现", async () => {
    const sealedRead = deferred<ImageDetail>();
    let hide = false;
    const { pending, box, setSafe } = heldNotes((image) => (hide ? sealedRead.promise : image));
    await screen.findByRole("heading", { name: "A.png" });
    fireEvent.change(box(), { target: { value: "hidden draft" } });
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    hide = true;
    setSafe(true);
    expect(screen.queryByRole("textbox", { name: "备注" })).toBeNull();
    await pending[0].finish();
    expect(screen.queryByRole("textbox", { name: "备注" })).toBeNull();
    await act(async () => sealedRead.reject({ code: "unknownImage" }));
    expect(screen.queryByRole("textbox", { name: "备注" })).toBeNull();
    expect(pending).toHaveLength(1);
  });

  it("失焦时还在输入法选字，等选字结束再提交完整备注", async () => {
    const { pending, box } = heldNotes();
    await screen.findByRole("heading", { name: "A.png" });
    fireEvent.compositionStart(box());
    fireEvent.change(box(), { target: { value: "toushi" } });
    expect(fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true, keyCode: 229 })).toBe(true);
    fireEvent.blur(box());
    expect(pending).toEqual([]);
    fireEvent.change(box(), { target: { value: "透视" } });
    fireEvent.compositionEnd(box(), { data: "透视" });
    expect(pending.map(({ edit }) => edit)).toEqual([{ kind: "setNote", text: "透视" }]);
    await pending[0].finish();
    expect(box().value).toBe("透视");
  });
});
