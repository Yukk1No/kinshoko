import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { App } from "./App";
import { backend, clean, library, selectionBar, sent } from "./App.fixtures";
import { card as sourceCard } from "./App.folder-directory.fixtures";
import { frozenFixture } from "./workspace/frozenSelection.fixtures";
import { workspaceCard } from "./test/workspacePage";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";

const image = (id: string, owner = "L1") => workspaceCard({ id, width: 100, height: 100 }, owner);
const card = (id: string) => document.querySelector<HTMLElement>(`[data-wall-item="${id}"]`)!;
const button = (name: RegExp) => within(selectionBar()!).getByRole("button", { name });
const desk = (onDesk: string | null) => ({ onDesk, favorites: [], recent: [], older: [] });

async function show(cards: WorkspaceCard[], freeze = () => Promise.resolve(cards)) {
  const fake = backend(library, clean, {
    workspace_browse: () => ({
      cards: cards.slice(0, 500),
      total: cards.length,
      nextCursor: cards.length > 500 ? "next" : null,
      status: { revision: "fixture-0", libraries: [] },
    }),
    ...frozenFixture(freeze),
    pin_reference: null,
    desk_reference_groups: desk(null),
  });
  render(<App />);
  await waitFor(() => expect(card(cards[0].id)).toBeTruthy());
  fireEvent.keyDown(card(cards[0].id), { key: " " });
  fireEvent.click(card(cards[1].id), { ctrlKey: true });
  await waitFor(() => expect(selectionBar()).toBeTruthy());
  return fake;
}

it("浮条从最后聚焦的卡片钉起，跨图库与 P 选用相同的来源、顺序和位置", async () => {
  const fake = await show([image("a"), image("b", "L2")]);
  const last = card("b");
  vi.spyOn(last, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 120, 100, 80));
  vi.spyOn(last.closest("[data-wall-scroller]")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 600));
  act(() => last.focus());
  const pin = button(/^钉住 2 张，P$/);
  act(() => pin.focus());
  expect(await screen.findByText("新建参考组")).toBeTruthy();
  fireEvent.click(pin);
  const expected = [
    { libraryId: "L1", imageId: "a", crop: null, shown: { x: 349, y: 159, width: 2, height: 2 } },
    { libraryId: "L2", imageId: "b", crop: null, shown: { x: 377, y: 187, width: 2, height: 2 } },
  ];
  await waitFor(() => expect(sent("pin_reference")).toEqual(expected));
  fake.on("desk_reference_groups", desk("current"));
  await act(() => emit("state-changed", { topics: ["reference-groups"] }));
  expect(await screen.findByText("加入当前参考组")).toBeTruthy();
  fireEvent.keyDown(last, { key: "p" });
  await waitFor(() => expect(sent("pin_reference")).toEqual([...expected, ...expected]));
  expect(sent("edit")).toEqual([]);
});

it("换搜索后同一格改从另一个图库展示，钉住新来源，保留当前参考组", async () => {
  const fake = await show([sourceCard("shared", "L1", "first"), image("old")]);
  fireEvent.click(button(/^钉住 2 张/));
  await waitFor(() => expect(sent("pin_reference")).toHaveLength(2));
  fake.on("desk_reference_groups", desk("current"));
  await act(() => emit("state-changed", { topics: ["reference-groups"] }));

  fake.on("workspace_browse", {
    cards: [sourceCard("shared", "L2", "second"), image("new")],
    total: 2,
    nextCursor: null,
    status: { revision: "fixture-0", libraries: [] },
  });
  const box = screen.getByRole("combobox", { name: "查找参考图" });
  fireEvent.change(box, { target: { value: "雨伞" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(card("new")).toBeTruthy());
  expect(sent("workspace_browse").at(-1)).toMatchObject({
    query: { conditions: { conditions: [{ any: [{ text: "雨伞" }] }] } },
  });
  fireEvent.click(card("shared"));
  fireEvent.click(card("new"), { ctrlKey: true });
  const pin = button(/^钉住 2 张/);
  act(() => pin.focus());
  expect(await screen.findByText("加入当前参考组")).toBeTruthy();
  fireEvent.click(pin);
  await waitFor(() =>
    expect(sent("pin_reference")).toMatchObject([
      { libraryId: "L1", imageId: "first" },
      { libraryId: "L1", imageId: "old" },
      { libraryId: "L2", imageId: "second" },
      { libraryId: "L1", imageId: "new" },
    ]),
  );
  expect(sent("new_reference_desk")).toEqual([]);
  expect(sent("switch_reference_group")).toEqual([]);
});

it("文件夹侧栏下参考组重读失败只报一次，放下旧去向", async () => {
  const fake = await show([image("a"), image("b")]);
  const pin = button(/^钉住 2 张，P$/);
  act(() => pin.focus());
  expect(await screen.findByText("新建参考组")).toBeTruthy();
  fake.on("desk_reference_groups", () => Promise.reject({ code: "unknownGroup" }));
  await act(() => emit("state-changed", { topics: ["reference-groups"] }));
  expect(await screen.findByText("没有这个参考组，可能已被删除")).toBeTruthy();
  expect(screen.queryByText("新建参考组")).toBeNull();
  act(() => pin.blur());
  act(() => pin.focus());
  expect(screen.getAllByText("没有这个参考组，可能已被删除")).toHaveLength(1);
  expect(sent("pin_reference")).toEqual([]);
});

it("图集收起时按封面钉，整理读数仍按全部页", async () => {
  const pages = [image("cover"), image("page")];
  await show([{ ...pages[0], set: { key: "pixiv:test", pages } }, image("other")]);
  expect(within(selectionBar()!).getByText("已选 3 张")).toBeTruthy();
  fireEvent.click(button(/钉住 2 张.*图集只钉封面/));
  await waitFor(() => expect(sent("pin_reference")).toMatchObject([{ imageId: "cover" }, { imageId: "other" }]));
});

it("等全选完成，再从冻结选择钉住前 20 张", async () => {
  const cards = Array.from({ length: 501 }, (_, index) => image(`p${index}`));
  const pending = Promise.withResolvers<WorkspaceCard[]>();
  await show(cards, () => pending.promise);
  fireEvent.keyDown(card("p0"), { key: "a", ctrlKey: true });
  fireEvent.click(button(/^钉住 2 张/));
  await act(async () => {});
  expect(sent("pin_reference")).toEqual([]);
  await act(() => pending.resolve(cards));
  expect(await within(selectionBar()!).findByText("已选 501 张")).toBeTruthy();
  fireEvent.click(button(/^钉住前 20 张/));
  await waitFor(() =>
    expect(sent("pin_reference")).toMatchObject(cards.slice(0, 20).map(({ id }) => ({ imageId: id, crop: null }))),
  );
  expect(sent("workspace_selection_action_chunk")).toHaveLength(1);
});
