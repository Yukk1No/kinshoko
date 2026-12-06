import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { App } from "./App";
import { backend, clean, library, page, selectionBar, sent, wallPage } from "./App.fixtures";
import { selectionFrame, workspaceCard } from "./test/workspacePage";

import { review, sources } from "./App.selection-across-libraries.fixtures";

it("Ctrl+A 后移到回收站，涵盖图片墙还未加载的图片", async () => {
  const ids = Array.from({ length: 3000 }, (_, i) => `p${i}`);
  const all = wallPage({
    ...page,
    total: ids.length,
    nextCursor: null,
    cards: ids.map((id) => ({ ...page.cards[0], id, thumbnail: `L1/${id}/256` })),
  });
  backend(library, clean, {
    workspace_browse: () => ({ ...all, cards: all.cards.slice(0, 500), nextCursor: "next" }),
    workspace_selection_chunk: () => selectionFrame(all.cards),
  });
  render(<App />);
  await screen.findAllByRole("img");
  fireEvent.keyDown(card("p0"), { key: "a", ctrlKey: true });
  const toolbar = await bar();
  expect(within(toolbar).getByText("已选 3,000 张")).toBeTruthy();
  fireEvent.click(within(toolbar).getByRole("button", { name: "移到回收站，Del" }));
  await waitFor(() => expect(sent("edit").at(-1)).toMatchObject({ ids, edits: [{ kind: "delete" }] }));
});

it("浏览结果刷新后保留仍匹配的未加载选择，不选中新加入的图", async () => {
  const ids = Array.from({ length: 502 }, (_, i) => `p${i}`);
  let visible = ids;
  let revision = "fixture-0";
  const currentPage = () =>
    wallPage(
      {
        ...page,
        total: visible.length,
        nextCursor: null,
        cards: visible.map((id) => ({ ...page.cards[0], id, thumbnail: `L1/${id}/256` })),
      },
      library,
      revision,
    );
  backend(library, clean, {
    workspace_browse: () => {
      const result = currentPage();
      return { ...result, cards: result.cards.slice(0, 500), nextCursor: `${revision}:500` };
    },
    workspace_select_all: ({ selectedIds }: { selectedIds?: string[] }) => review(currentPage().cards, selectedIds),
    workspace_selection_chunk: () => selectionFrame(currentPage().cards),
  });
  render(<App />);
  await screen.findAllByRole("img");
  fireEvent.keyDown(card("p0"), { key: "a", ctrlKey: true });
  expect(await within(await bar()).findByText("已选 502 张")).toBeTruthy();
  revision = "fixture-refresh";
  visible = ["new", ...ids.slice(0, -1)];
  await act(() => emit("workspace-changed", currentPage().status));
  await waitFor(() => expect(card("new")).toBeTruthy());
  expect(await within(await bar()).findByText("已选 501 张")).toBeTruthy();
  expect(sent("workspace_select_all").at(-1)).toMatchObject({ selectedIds: ["p499", "p500", "p501"] });
  fireEvent.click(within(await bar()).getByRole("button", { name: "移到回收站，Del" }));
  await waitFor(() =>
    expect(sent("edit").at(-1)).toMatchObject({ ids: ids.slice(0, -1), edits: [{ kind: "delete" }] }),
  );
});

it.each([499, 500])("刷新后移到回收站不包含后来进入图集的新页（图集位置 %i）", async (at) => {
  const singles = Array.from({ length: 501 }, (_, i) => `p${i}`);
  const makeCard = (id: string) => workspaceCard({ id, width: 100, height: 100 });
  const cover = makeCard("cover");
  const originalPages = [cover, makeCard("original")];
  let revision = "fixture-0";
  const result = () => {
    const pages = revision === "fixture-0" ? originalPages : [...originalPages, makeCard("new-page")];
    const cards = singles.map(makeCard);
    cards.splice(at, 0, { ...cover, set: { key: "pixiv:test", pages } });
    if (revision !== "fixture-0") cards[0] = { ...cards[0], width: 200 };
    return { cards, total: cards.length, images: singles.length + pages.length, status: { revision, libraries: [] } };
  };
  backend(library, clean, {
    workspace_browse: () => {
      const page = result();
      return { ...page, cards: page.cards.slice(0, 500), nextCursor: `${revision}:500` };
    },
    workspace_select_all: ({ selectedIds }: { selectedIds?: string[] }) => review(result().cards, selectedIds),
    workspace_selection_chunk: () => selectionFrame(result().cards),
  });
  render(<App />);
  await screen.findAllByRole("img");
  fireEvent.keyDown(card("p0"), { key: "a", ctrlKey: true });
  expect(await within(await bar()).findByText("已选 503 张")).toBeTruthy();
  revision = "fixture-expanded-set";
  await act(() => emit("workspace-changed", result().status));
  fireEvent.click(within(await bar()).getByRole("button", { name: "移到回收站，Del" }));
  await waitFor(() => {
    const edit = sent("edit").at(-1) as { ids: string[]; edits: { kind: string }[] } | undefined;
    expect(edit?.edits).toEqual([{ kind: "delete" }]);
    expect(edit?.ids).toHaveLength(503);
    expect(new Set(edit?.ids)).toEqual(new Set([...singles, "cover", "original"]));
  });
});

it("图集换封面后，删除的图片与多选栏计数一致", async () => {
  const singles = Array.from({ length: 501 }, (_, i) => `p${i}`);
  const makeCard = (id: string) => workspaceCard({ id, width: 100, height: 100 });
  let revision = "fixture-0";
  const result = () => {
    const pages = (revision === "fixture-0" ? ["cover", "original"] : ["new-cover", "cover", "original"]).map(makeCard);
    const cards = [{ ...pages[0], set: { key: "pixiv:test", pages } }, ...singles.map(makeCard)];
    return { cards, total: cards.length, images: singles.length + pages.length, status: { revision, libraries: [] } };
  };
  backend(library, clean, {
    workspace_browse: () => {
      const page = result();
      return { ...page, cards: page.cards.slice(0, 500), nextCursor: `${revision}:500` };
    },
    workspace_select_all: ({ selectedIds }: { selectedIds?: string[] }) => review(result().cards, selectedIds),
    workspace_selection_chunk: () => selectionFrame(result().cards),
  });
  render(<App />);
  await screen.findAllByRole("img");
  fireEvent.keyDown(card("p0"), { key: "a", ctrlKey: true });
  expect(await within(await bar()).findByText("已选 503 张")).toBeTruthy();
  revision = "fixture-new-cover";
  await act(() => emit("workspace-changed", result().status));
  await waitFor(() => expect(card("new-cover")).toBeTruthy());
  const count = within(await bar()).getByText(/已选 \d+ 张/).textContent;
  fireEvent.keyDown(card("p0"), { key: "Delete" });
  await waitFor(() => {
    const edit = sent("workspace_edit_sources").at(-1) as
      | { targets: { imageId: string }[]; edits: { kind: string }[] }
      | undefined;
    expect(edit?.edits).toEqual([{ kind: "delete" }]);
    expect(new Set(edit?.targets.map(({ imageId }) => imageId))).toEqual(new Set([...singles, "cover", "original"]));
  });
  expect(count).toBe("已选 503 张");
});

it("打开图集时在墙上全选，收起图集后仍选中它的各页", async () => {
  const makeCard = (id: string) => workspaceCard({ id, width: 100, height: 100 });
  const pages = ["cover", "original"].map(makeCard);
  const cards = [{ ...pages[0], set: { key: "pixiv:test", pages } }, makeCard("other")];
  backend(library, clean, {
    workspace_browse: () => ({
      cards,
      total: cards.length,
      images: 3,
      nextCursor: null,
      status: { revision: "fixture-0", libraries: [] },
    }),
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "2 张" }));
  await waitFor(() => expect(card("original")).toBeTruthy());
  fireEvent.keyDown(card("other"), { key: "a", ctrlKey: true });
  fireEvent.pointerDown(document.querySelector(".topbar")!);
  await waitFor(() => expect(card("original")).toBeNull());
  fireEvent.click(within(await bar()).getByRole("button", { name: "移到回收站，Del" }));
  await waitFor(() => {
    const edit = sent("edit").at(-1) as { ids: string[]; edits: { kind: string }[] } | undefined;
    expect(edit?.edits).toEqual([{ kind: "delete" }]);
    expect(new Set(edit?.ids)).toEqual(new Set(["cover", "original", "other"]));
  });
});

it.each([
  { close: false, reselect: false },
  { close: true, reselect: false },
  { close: true, reselect: true },
])("修改全选后的图集选页（收起：$close，重新选中：$reselect）", async ({ close, reselect }) => {
  const makeCard = (id: string) => workspaceCard({ id, width: 100, height: 100 });
  const pages = ["cover", "keep", "original"].map(makeCard);
  const cards = [{ ...pages[0], set: { key: "pixiv:test", pages } }, makeCard("other"), makeCard("outside")];
  backend(library, clean, {
    workspace_browse: () => ({
      cards,
      total: cards.length,
      images: 5,
      nextCursor: null,
      status: { revision: "fixture-0", libraries: [] },
    }),
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "3 张" }));
  await waitFor(() => expect(card("keep")).toBeTruthy());
  fireEvent.keyDown(card("other"), { key: "a", ctrlKey: true });
  expect(within(await bar()).getByText("已选 5 张")).toBeTruthy();
  fireEvent.click(card("keep"), { ctrlKey: true });
  expect(within(await bar()).getByText("已选 4 张")).toBeTruthy();
  if (reselect) fireEvent.click(card("keep"), { ctrlKey: true });
  if (close) {
    fireEvent.click(card("outside"), { ctrlKey: true });
    await waitFor(() => expect(card("keep")).toBeNull());
  }
  const ids = ["cover", "original", "other", ...(close ? [] : ["outside"]), ...(reselect ? ["keep"] : [])];
  expect(within(await bar()).getByText(`已选 ${ids.length} 张`)).toBeTruthy();
  fireEvent.click(within(await bar()).getByRole("button", { name: "移到回收站，Del" }));
  await waitFor(() => {
    const edit = sent("edit").at(-1) as { ids: string[]; edits: { kind: string }[] } | undefined;
    expect(edit?.edits).toEqual([{ kind: "delete" }]);
    expect(new Set(edit?.ids)).toEqual(new Set(ids));
  });
});

it("全选仍在加载时按 Delete 不会删除旧选择", async () => {
  const cards = Array.from({ length: 501 }, (_, i) => workspaceCard({ id: `p${i}`, width: 100, height: 100 }));
  const pending = Promise.withResolvers<typeof cards>();
  backend(library, clean, {
    workspace_browse: () => ({
      cards: cards.slice(0, 500),
      total: cards.length,
      nextCursor: "next",
      status: { revision: "fixture-0", libraries: [] },
    }),
    workspace_selection_chunk: () => selectionFrame(pending.promise),
  });
  render(<App />);
  await screen.findAllByRole("img");
  pick("p0", "p1");
  expect(within(await bar()).getByText("已选 2 张")).toBeTruthy();
  fireEvent.keyDown(card("p0"), { key: "a", ctrlKey: true });
  expect(sent("workspace_selection_chunk")).toHaveLength(1);
  fireEvent.keyDown(card("p0"), { key: "Delete" });
  await act(async () => {});
  expect(sent("workspace_edit_sources")).toHaveLength(0);
  await act(() => pending.resolve(cards));
  expect(await within(await bar()).findByText("已选 501 张")).toBeTruthy();
  fireEvent.keyDown(card("p0"), { key: "Delete" });
  await waitFor(() =>
    expect(sent("workspace_edit_sources")).toMatchObject([
      { targets: cards.map(({ id }) => ({ imageId: id })), edits: [{ kind: "delete" }] },
    ]),
  );
});

it.each([
  "toolbar trash",
  "toolbar folder",
  "menu trash",
  "keyboard pin",
  "menu pin",
  "keyboard copy",
  "menu copy",
  "drag",
  "tag",
])("全选仍在加载时不操作旧选择（%s）", async (entry) => {
  const cards = Array.from({ length: 501 }, (_, i) => workspaceCard({ id: `p${i}`, width: 100, height: 100 }));
  const pending = Promise.withResolvers<typeof cards>();
  backend(library, clean, {
    workspace_browse: () => ({
      cards: cards.slice(0, 500),
      total: cards.length,
      nextCursor: "next",
      status: { revision: "fixture-0", libraries: [] },
    }),
    workspace_selection_chunk: () => selectionFrame(pending.promise),
  });
  render(<App />);
  await screen.findAllByRole("img");
  if (entry.endsWith("copy")) pick("p0");
  else {
    pick("p0", "p1");
    expect(within(await bar()).getByText("已选 2 张")).toBeTruthy();
  }
  fireEvent.keyDown(card("p0"), { key: "a", ctrlKey: true });
  expect(sent("workspace_selection_chunk")).toHaveLength(1);
  if (entry === "toolbar trash") {
    fireEvent.click(within(await bar()).getByRole("button", { name: "移到回收站，Del" }));
  } else if (entry === "toolbar folder") {
    const put = within(await bar()).getByRole("button", { name: "移到文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    fireEvent.click(put);
    fireEvent.click(await screen.findByRole("menuitem", { name: /发型/ }));
  } else if (entry === "keyboard pin") {
    fireEvent.keyDown(card("p0"), { key: "p" });
  } else if (entry === "keyboard copy") {
    fireEvent.keyDown(card("p0"), { key: "c", ctrlKey: true });
  } else if (entry === "drag") {
    const setData = vi.fn();
    expect(fireEvent.dragStart(card("p0"), { dataTransfer: { setData } })).toBe(false);
    expect(setData).not.toHaveBeenCalled();
  } else if (entry === "tag") {
    const input = screen.getByRole("combobox", { name: "标签名" });
    input.focus();
    fireEvent.change(input, { target: { value: "测试标签" } });
    const list = await screen.findByRole("listbox", { name: "标签名" });
    fireEvent.click(await within(list).findByRole("option", { name: /^新建/ }));
  } else {
    const menuName = { "menu pin": /钉住.*2/, "menu trash": /回收站/, "menu copy": /复制图片/ }[entry];
    fireEvent.contextMenu(card("p0"));
    fireEvent.click(await screen.findByRole("menuitem", { name: menuName }));
  }
  await act(async () => {});
  expect(sent("edit")).toHaveLength(0);
  expect(sent("workspace_edit_sources")).toHaveLength(0);
  expect(sent("pin_reference")).toHaveLength(0);
  expect(sent("copy_reference_image")).toHaveLength(0);
  expect(sent("edit_tags")).toHaveLength(0);
  await act(() => pending.resolve(cards));
  expect(await within(await bar()).findByText("已选 501 张")).toBeTruthy();
});

it("全选后在查看器换图，返回墙上能删除当前选中的图", async () => {
  backend(library, clean);
  render(<App />);
  await screen.findAllByRole("img");
  fireEvent.keyDown(card("a"), { key: "a", ctrlKey: true });
  expect(within(await bar()).getByText("已选 2 张")).toBeTruthy();
  pick("a");
  fireEvent.keyDown(card("a"), { key: "Enter" });
  const viewer = await screen.findByRole("region", { name: "原图查看器" });
  fireEvent.click(within(viewer).getByRole("button", { name: "下一张" }));
  await waitFor(() => expect(viewer.querySelector("img")?.getAttribute("src")).toContain("/b/full"));
  fireEvent.keyDown(viewer, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull());
  expect(card("b").getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(card("b"), { key: "Delete" });
  await waitFor(() =>
    expect(sent("workspace_edit_sources").at(-1)).toMatchObject({
      targets: [{ imageId: "b" }],
      edits: [{ kind: "delete" }],
    }),
  );
});

function start() {
  const first = page.cards[0];
  const fake = backend(library, clean, {
    workspace_browse: () =>
      wallPage({
        ...page,
        total: 4,
        nextCursor: null,
        cards: Object.keys(sources).map((id) => ({ ...first, id, thumbnail: `L1/${id}/256` })),
      }),
  });
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } })
    .__TAURI_INTERNALS__;
  const invoke = internals.invoke;
  internals.invoke = async (...args) => {
    const value = await invoke(...args);
    if (!String(args[0]).endsWith("|workspace_browse")) return value;
    const result = value as { cards: { id: string }[] };
    return {
      ...result,
      cards: result.cards.map((card) => ({
        ...card,
        libraryId: sources[card.id][0].libraryId,
        imageId: sources[card.id][0].imageId,
        sources: sources[card.id],
      })),
    };
  };
  render(<App />);
  return fake;
}

const card = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
const pick = (first: string, ...rest: string[]) => {
  fireEvent.keyDown(card(first), { key: " " });
  for (const id of rest) fireEvent.click(card(id), { ctrlKey: true });
};
const bar = () =>
  waitFor(() => {
    const toolbar = selectionBar();
    if (!toolbar) throw new Error("多选悬浮栏不在");
    return toolbar;
  });
/** 退场动画结束后读：离开中的悬浮栏还留在 DOM 里，不能算还在。 */
const settled = () => new Promise((done) => setTimeout(done, 1000));

describe("多选悬浮栏：选择跨图库", () => {
  it("两库整理写回期间另选两张，只清除提交时的选择", async () => {
    const pending = Promise.withResolvers<never[]>();
    const fake = start();
    fake.on("workspace_edit_sources", () => pending.promise);
    await screen.findAllByRole("img");
    pick("a", "x");
    fireEvent.click(within(await bar()).getByRole("button", { name: "移到回收站，Del" }));
    await waitFor(() => expect(sent("workspace_edit_sources")).toHaveLength(1));
    fireEvent.click(card("b"));
    fireEvent.click(card("m"), { ctrlKey: true });
    expect(card("b").getAttribute("aria-selected")).toBe("true");
    expect(card("m").getAttribute("aria-selected")).toBe("true");
    await act(async () => pending.resolve([]));
    expect(card("b").getAttribute("aria-selected")).toBe("true");
    expect(card("m").getAttribute("aria-selected")).toBe("true");
  });

  it("加选另一个图库的图，悬浮栏留下，读数跟上，文件夹操作禁用", async () => {
    start();
    await screen.findAllByRole("img");
    pick("a", "b");
    await waitFor(async () =>
      expect(within(await bar()).getByRole("button", { name: "移到文件夹" })).toHaveProperty("disabled", false),
    );

    fireEvent.click(card("x"), { ctrlKey: true });
    await settled();
    const toolbar = await bar();
    expect(within(toolbar).getByText("已选 3 张")).toBeTruthy();
    expect(within(toolbar).getByRole("button", { name: "移到文件夹" })).toHaveProperty("disabled", true);

    fireEvent.click(card("x"), { ctrlKey: true });
    await waitFor(() =>
      expect(within(selectionBar()!).getByRole("button", { name: "移到文件夹" })).toHaveProperty("disabled", false),
    );
  });

  it("移到回收站按图库写入，只动卡片显示的那份来源，然后取消选择", async () => {
    start();
    await screen.findAllByRole("img");
    pick("a", "x", "m");
    await settled();
    fireEvent.click(within(await bar()).getByRole("button", { name: "移到回收站，Del" }));
    await waitFor(() =>
      expect(sent("workspace_edit_sources").at(-1)).toMatchObject({
        targets: [
          { libraryId: "L1", imageId: "a", contentId: "a" },
          { libraryId: "L2", imageId: "x", contentId: "x" },
          { libraryId: "L1", imageId: "m", contentId: "m" },
        ],
        edits: [{ kind: "delete" }],
      }),
    );
    expect(sent("edit")).toEqual([]);
    await waitFor(() => expect(selectionBar()).toBeNull());
  });

  it("显示的来源都在同一个图库、但含多份来源的图：文件夹跟右键菜单一样可用，写入那份来源", async () => {
    start();
    await screen.findAllByRole("img");
    pick("a", "m");
    await settled();
    const put = within(await bar()).getByRole("button", { name: "移到文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    fireEvent.click(put);
    fireEvent.click(await screen.findByRole("menuitem", { name: /发型/ }));
    await waitFor(() =>
      expect(sent("workspace_edit_sources").at(-1)).toMatchObject({
        targets: [
          { libraryId: "L1", imageId: "a" },
          { libraryId: "L1", imageId: "m" },
        ],
        edits: [{ kind: "addToFolder", folderId: "F2" }],
      }),
    );
    expect(selectionBar()).toBeTruthy();
  });

  it("取消选择在跨图库时照常可用", async () => {
    start();
    await screen.findAllByRole("img");
    pick("a", "x");
    await settled();
    fireEvent.click(within(await bar()).getByRole("button", { name: "取消选择" }));
    await waitFor(() => expect(selectionBar()).toBeNull());
    expect(document.querySelectorAll('.card[aria-selected="true"]').length).toBe(0);
  });
});
