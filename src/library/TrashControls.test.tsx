import { expect, it, vi } from "vitest";
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { chooseValue, optionNames } from "../test/select";
import { forest, actions, answers, calls, inA } from "./SidebarMenus.fixtures";
import { TrashControls } from "./TrashControls";
import { TrashWall, TrashBarSlot, TrashOrigin } from "./TrashWall";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { card } from "../wall/useWallActions.fixtures";

function setup(duplicate = false) {
  const removeCards = vi.fn(() => vi.fn());
  const cards = ["A", "B"].map((id) => ({ ...card(id, id), imageId: "x" }));
  const value = forest();
  if (duplicate) {
    value.status.libraries = value.providers.map(({ registration }) => {
      registration.library.name = "参考";
      registration.library.root = "/store/" + registration.library.id + "/art/ref";
      return registration;
    });
  }
  value.providers[1].sidebar!.trash = 1;
  const onScope = vi.fn();
  const show = (scope: WorkspaceScope = { kind: "trash" }, single = false, safeMode = true) => (
    <TrashWall status={value.status} cards={cards} removeCards={removeCards}>
      <TrashBarSlot />
      <TrashControls
        connected={single ? value.providers.slice(0, 1) : value.providers}
        offline={single ? 1 : 0}
        loaded
        scope={scope}
        generation="fixed"
        revision="r"
        onScope={onScope}
        safeMode={safeMode}
      />
      <TrashOrigin id="A" />
      <TrashOrigin id="B" />
    </TrashWall>
  );
  fakeBackend.typed(actions());
  const view = render(show());
  return {
    cards,
    removeCards,
    onScope,
    update: (...args: Parameters<typeof show>) => view.rerender(show(...args)),
    value,
  };
}

it("filters only connected libraries, labels each copy and disables emptying an empty library", async () => {
  const { onScope, update, value } = setup();
  expect(screen.getByText("人物参考")).toBeTruthy();
  expect(screen.getByText("风景参考")).toBeTruthy();
  // 图库名是左下角的归属标记，留在卡片里面，不能点。
  const origin = screen.getByText("人物参考").closest(".k-mark")!;
  expect(origin.tagName).toBe("SPAN");
  expect(origin.parentElement?.className).toBe("k-media-corner is-bottomStart");
  const select = screen.getByRole("combobox", { name: "回收站" });
  expect(select.textContent).toBe("全部");
  expect(await optionNames(select)).toEqual(["全部", "人物参考（2 张）", "风景参考（1 张）"]);
  await chooseValue(select, "B");
  expect(onScope).toHaveBeenCalledWith({ kind: "library", libraryId: "B", scope: { kind: "trash" } });
  update(inA({ kind: "trash" }));
  expect(select.textContent).toBe("人物参考（2 张）");
  await chooseValue(select, "");
  expect(onScope).toHaveBeenLastCalledWith({ kind: "trash" });
  value.providers[0].sidebar!.trash = 0;
  update({ kind: "trash" }, true);
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.getByText("有 1 个图库未连接，暂不显示")).toBeTruthy();
  expect(screen.getByRole("button", { name: "清空回收站" })).toHaveProperty("disabled", true);
});

const preview = [
  {
    libraryId: "A",
    error: null,
    preview: { imageIds: ["x", "y"], token: "a", groups: [{ groupId: "g", name: "光影", imageIds: ["x"] }] },
  },
  { libraryId: "B", error: null, preview: { imageIds: ["x"], token: "b", groups: [] } },
];

it("清空时断连的图库只显示库名和原因，其他图库仍按预览删除", async () => {
  setup();
  answers.preview_empty_trash_batch = [preview[0], { libraryId: "B", preview: null, error: { code: "staleLibrary" } }];
  answers.permanent_delete_batch = [];
  fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  const failure = await dialog.findByText(/图库已切换或关闭/);
  expect(failure.textContent).toBe("「风景参考」：图库已切换或关闭，请重新操作");
  expect(dialog.getAllByRole("checkbox")).toHaveLength(1);
  fireEvent.click(dialog.getByRole("button", { name: "永久删除 2 张" }));
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      command: "permanent_delete_batch",
      args: { groups: [{ libraryId: "A", imageIds: ["x", "y"], token: "a" }] },
    }),
  );
});

it("updates group impact and sends only checked previews even with matching image IDs", async () => {
  const { cards, removeCards } = setup();
  answers.preview_empty_trash_batch = preview;
  answers.permanent_delete_batch = [];
  fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  const a = await dialog.findByRole("checkbox", { name: "人物参考（2 张）" });
  const b = dialog.getByRole("checkbox", { name: "风景参考（1 张）" });
  expect(dialog.getByText(/里的 3 张图/)).toBeTruthy();
  expect(dialog.getByText("这些参考组会缺图")).toBeTruthy();
  expect(dialog.getByText("缺 1 张")).toBeTruthy();
  expect(dialog.getByRole("button", { name: "永久删除 3 张" }).className).toBe("k-btn is-danger");
  const thumbnails = () => Array.from(screen.getByRole("alertdialog").querySelectorAll("img"), (img) => img.src);
  expect(thumbnails()).toEqual(["A/x", "B/x", "A/y"].map((id) => expect.stringContaining(id)));
  fireEvent.click(a);
  expect(thumbnails()).toEqual([expect.stringContaining("B/x")]);
  expect(dialog.queryByText(/光影/)).toBeNull();
  expect(dialog.getByText(/里的 1 张图/)).toBeTruthy();
  fireEvent.click(b);
  const confirm = dialog.getByRole("button", { name: "永久删除 0 张" });
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.click(b);
  expect(removeCards).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(removeCards).toHaveBeenCalledWith([cards[1]], "purge");
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      command: "permanent_delete_batch",
      args: { groups: [{ libraryId: "B", imageIds: ["x"], token: "b" }] },
    }),
  );
});

it("核对时的提示就在说明的位置，核对完换成张数，不另起一段", async () => {
  setup();
  let finish: (value: unknown) => void = () => {};
  answers.preview_empty_trash_batch = new Promise((resolve) => {
    finish = resolve;
  });
  fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
  const dialog = await screen.findByRole("alertdialog");
  const description = () => document.getElementById(dialog.getAttribute("aria-describedby") ?? "");
  expect(description()?.textContent).toBe("正在核对参考组…");
  expect(within(dialog).getByRole("status").parentElement).toBe(description());
  finish(preview);
  await within(dialog).findByText(/里的 3 张图/);
  expect(description()?.textContent).toContain("里的 3 张图");
  expect(within(dialog).queryByRole("status")).toBeNull();
});

it("清空多库时先各预览一张，再按顺序补到五张，删除仍提交全部核对过的图片", async () => {
  setup();
  const groups = [
    { libraryId: "A", imageIds: ["x", "y", "z", "u", "v", "w"], token: "a" },
    { libraryId: "B", imageIds: ["x", "y"], token: "b" },
  ];
  answers.preview_empty_trash_batch = groups.map(({ libraryId, ...batch }) => ({
    libraryId,
    error: null,
    preview: { ...batch, groups: [] },
  }));
  answers.permanent_delete_batch = [];
  fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
  const dialog = await screen.findByRole("alertdialog");
  const b = await within(dialog).findByRole("checkbox", { name: "风景参考（2 张）" });
  const thumbnails = () => Array.from(dialog.querySelectorAll("img"), (img) => img.src);
  expect(thumbnails()).toEqual(["A/x", "B/x", "A/y", "A/z", "A/u"].map((id) => expect.stringContaining(id)));
  expect(dialog.querySelector("[data-more]")?.getAttribute("data-more")).toBe("+3");
  fireEvent.click(b);
  expect(thumbnails()).toEqual(["A/x", "A/y", "A/z", "A/u", "A/v"].map((id) => expect.stringContaining(id)));
  fireEvent.click(b);
  fireEvent.click(within(dialog).getByRole("button", { name: "永久删除 8 张" }));
  await waitFor(() => expect(calls.at(-1)).toEqual({ command: "permanent_delete_batch", args: { groups } }));
});

it("retires batch previews on a safe mode change", async () => {
  const { update } = setup();
  update({ kind: "trash" }, false, false);
  answers.preview_empty_trash_batch = preview;
  fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
  await screen.findByText(/光影/);
  expect(screen.getByRole("alertdialog").querySelectorAll("img")).toHaveLength(3);
  update({ kind: "trash" }, false, true);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.queryByText(/光影/)).toBeNull();
  expect(calls.map((c) => c.command)).toEqual(["preview_empty_trash_batch"]);
});

it("uses single library confirmation for the filter", async () => {
  const { update } = setup();
  update(inA({ kind: "trash" }));
  answers.preview_empty_trash = preview[0].preview;
  fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
  await screen.findByText(/光影/);
  expect(screen.getByRole("alertdialog").querySelectorAll("img")).toHaveLength(2);
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(calls[0]).toEqual({ command: "preview_empty_trash", args: { libraryId: "A" } });
});

it("puts focus on cancel and holds the confirmation open while the deletion is running", async () => {
  const { update } = setup();
  update(inA({ kind: "trash" }));
  let finish = () => {};
  answers.preview_empty_trash = preview[0].preview;
  answers.permanent_delete = new Promise<null>((resolve) => {
    finish = () => resolve(null);
  });
  fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
  const dialog = await screen.findByRole("alertdialog");
  const cancel = within(dialog).getByRole("button", { name: "取消" });
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  await within(dialog).findByText(/光影/);
  expect(cancel.className).toBe("k-btn");
  const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "永久删除 2 张" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.getByRole("alertdialog")).toBe(dialog);
  expect(calls.filter((c) => c.command === "permanent_delete")).toHaveLength(1);
  finish();
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

it("同名图库的角标、筛选和批量清空确认都保留可区分的路径", async () => {
  setup(true);
  answers.preview_empty_trash_batch = preview;
  expect(screen.getByText("参考 …/A/art/ref")).toBeTruthy();
  expect(screen.getByText("参考 …/B/art/ref")).toBeTruthy();
  expect(await optionNames(screen.getByRole("combobox"))).toEqual([
    "全部",
    "参考 …/A/art/ref（2 张）",
    "参考 …/B/art/ref（1 张）",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  await dialog.findByRole("checkbox", { name: "参考 …/B/art/ref（1 张）" });
});

it("同名图库单独清空仍按原编号预览，确认中标明路径", async () => {
  setup(true).update(inA({ kind: "trash" }));
  answers.preview_empty_trash = preview[0].preview;
  fireEvent.click(screen.getByRole("button", { name: "清空回收站" }));
  await screen.findByText(/光影/);
  expect(screen.getByRole("alertdialog").textContent).toContain("参考 …/A/art/ref");
  expect(calls[0].args).toEqual({ libraryId: "A" });
});
