import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App";
import { backend, clean, library, sent } from "./App.fixtures";
import { status } from "./subscriptions/subscriptions.fixtures";
import "./test/subscriptionsPage";
import { workspaceCard, workspacePage } from "./test/workspacePage";

const card = (id: string) => document.querySelector<HTMLElement>(`.card[data-id="${id}"]`)!;
const key = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

type Edit = { targets: { imageId: string; libraryId: string }[]; edits: { kind: string }[] };

async function setup({ restore = Promise.resolve(), fail = false, partial = false } = {}) {
  const other = { id: "L2", name: "私人收藏", root: "E:\\私人收藏" };
  const deleted = new Set<string>();
  backend(library, clean, {
    subscription_status: () => status(),
    subscriptions: [],
    registered_libraries: [library, other].map((library) => ({ library, unavailable: null })),
    workspace_browse: ({ query }: { query: { scope: { libraryId?: string } } }) => {
      if (query.scope.libraryId === other.id) {
        return workspacePage([{ id: "e", width: 100, height: 100 }], 1, null, other.id);
      }
      const ids = ["a", "b", "c", "d"].filter((id) => !deleted.has(id));
      const page = workspacePage(ids.map((id) => ({ id, width: 100, height: 100 })));
      if (partial) {
        page.cards.push(workspaceCard({ id: "e", width: 100, height: 100 }, other.id));
        page.total++;
      }
      page.status.revision = "fixture-0";
      return page;
    },
    workspace_edit_sources: async ({ targets, edits }: Edit) => {
      const failure = (libraryId: string) => [{ libraryId, error: { code: "message", message: "图库忙" } }];
      if (edits[0].kind === "restore") {
        await restore;
        if (fail) return failure(library.id);
      }
      for (const { imageId, libraryId } of targets) {
        if (libraryId === other.id) continue;
        if (edits[0].kind === "delete") deleted.add(imageId);
        else if (edits[0].kind === "restore") deleted.delete(imageId);
      }
      return targets.some((target) => target.libraryId === other.id) ? failure(other.id) : [];
    },
  });
  render(<App />);
  await screen.findAllByRole("img");
  card("b").focus();
  key(" ");
  if (partial) {
    fireEvent.click(card("e"), { ctrlKey: true });
    card("b").focus();
  }
  key("Delete");
  const undo = await screen.findByRole("button", { name: "撤销" });
  await waitFor(() => expect(card("b")).toBeNull());
  expect(document.activeElement === card("c")).toBe(true);
  return undo;
}

function clickUndo(button: HTMLElement) {
  // jsdom 不执行 mousedown 默认移焦，只有事件未取消时才补上。
  act(() => {
    if (fireEvent.mouseDown(button, { button: 0 })) button.focus();
    fireEvent.mouseUp(button);
    fireEvent.click(button);
  });
}

it("删 b 后鼠标撤销，焦点留在接替格 c，直接按左键走到恢复的 b", async () => {
  const undo = await setup();
  clickUndo(undo);
  await waitFor(() => expect(card("b")).toBeTruthy());
  await waitFor(() => expect(undo.isConnected).toBe(false));
  expect(sent("workspace_edit_sources").at(-1)).toMatchObject({
    targets: [{ imageId: "b" }],
    edits: [{ kind: "restore" }],
  });
  expect(document.querySelector('.card[aria-selected="true"]')).toBeNull();
  expect(document.activeElement === card("c")).toBe(true);
  key("ArrowLeft");
  expect(document.activeElement === card("b")).toBe(true);
  expect(card("b").getAttribute("aria-selected")).toBe("true");
});

it.each(["查找参考图", "备注", "另一格"])("撤销回包晚到，不从%s抢回焦点", async (target) => {
  const pending = Promise.withResolvers<void>();
  const undo = await setup({ restore: pending.promise });
  if (target === "另一格") card("a").focus();
  clickUndo(undo);
  if (target === "备注") fireEvent.keyDown(card("a"), { key: " " });
  const next = target === "另一格" ? card("a") : await screen.findByLabelText(target);
  if (target === "查找参考图") await waitFor(() => expect(undo.isConnected).toBe(false));
  if (target !== "另一格") act(() => next.focus());
  await waitFor(() => expect(undo.isConnected).toBe(false));
  await act(() => pending.resolve());
  await waitFor(() => expect(card("b")).toBeTruthy());
  expect(document.activeElement === next).toBe(true);
});

it.each(["私人收藏（2 张）", "订阅"])("撤销期间切去%s，旧墙不拉回焦点", async (name) => {
  const pending = Promise.withResolvers<void>();
  const undo = await setup({ restore: pending.promise });
  clickUndo(undo);
  const destination = screen.getByRole("button", { name });
  fireEvent.click(destination);
  if (name === "订阅") await screen.findByRole("main", { name });
  else await waitFor(() => expect(card("e")).toBeTruthy());
  const next = name === "订阅" ? destination : card("e");
  act(() => next.focus());
  await act(() => pending.resolve());
  await waitFor(() => expect(undo.isConnected).toBe(false));
  expect(document.activeElement === next).toBe(true);
  expect(screen.getByRole("button", { name, current: "page" })).toBeTruthy();
});

it("撤销期间切窗失焦，不重新聚焦格子", async () => {
  const pending = Promise.withResolvers<void>();
  clickUndo(await setup({ restore: pending.promise }));
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  try {
    card("c").blur();
    fireEvent.blur(window);
    await act(() => pending.resolve());
    await waitFor(() => expect(card("b")).toBeTruthy());
    expect(document.activeElement).toBe(document.body);
  } finally {
    focus.mockRestore();
  }
});

it("连删后逆序点两条撤销，各自只恢复成功的图片，焦点留在 d", async () => {
  const first = await setup({ partial: true });
  expect(sent("workspace_edit_sources")[0]).toMatchObject({
    targets: expect.arrayContaining([expect.objectContaining({ imageId: "e" })]),
  });
  await waitFor(() => expect(card("e")).toBeTruthy());
  key(" ");
  key("Delete");
  const newest = await waitFor(() => {
    const buttons = screen.getAllByRole("button", { name: "撤销", hidden: true });
    expect(buttons).toHaveLength(2);
    return buttons.find((button) => button !== first)!;
  });
  expect(document.activeElement === card("d")).toBe(true);
  clickUndo(newest);
  await waitFor(() => expect(card("c")).toBeTruthy());
  expect(card("b")).toBeNull();
  expect(document.activeElement === card("d")).toBe(true);
  clickUndo(first);
  await waitFor(() => expect(card("b")).toBeTruthy());
  expect(document.activeElement === card("d")).toBe(true);
  expect(sent("workspace_edit_sources").slice(2)).toMatchObject([
    { targets: [{ imageId: "c" }], edits: [{ kind: "restore" }] },
    { targets: [{ imageId: "b" }], edits: [{ kind: "restore" }] },
  ]);
});

it("撤销失败后仍留在接替格", async () => {
  const undo = await setup({ fail: true });
  clickUndo(undo);
  await screen.findByText(/有图库没有整理完/);
  await waitFor(() => expect(undo.isConnected).toBe(false));
  expect(card("b")).toBeNull();
  expect(document.activeElement === card("c")).toBe(true);
});
