import { emit } from "@tauri-apps/api/event";
import { expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import { backend, clean, library, selectionBar, sent } from "./App.fixtures";
import { workspaceCard } from "./test/workspacePage";

const card = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
const bar = () =>
  waitFor(() => {
    const toolbar = selectionBar();
    if (!toolbar) throw new Error("多选悬浮栏不在");
    return toolbar;
  });

it.each([true, false])("取消选中封面后收起图集（全选：%s）", async (selectAll) => {
  const makeCard = (id: string) => workspaceCard({ id, width: 100, height: 100 });
  const pages = ["cover", "p1", "p2"].map(makeCard);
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
  const badge = await screen.findByRole("button", { name: "3 张" });
  if (!selectAll) fireEvent.keyDown(card("other"), { key: " " });
  fireEvent.click(badge);
  await waitFor(() => expect(card("p2")).toBeTruthy());
  if (selectAll) {
    fireEvent.keyDown(card("other"), { key: "a", ctrlKey: true });
  } else {
    for (const id of ["cover", "p1", "p2"]) fireEvent.click(card(id), { ctrlKey: true });
  }
  fireEvent.click(card("cover"), { ctrlKey: true });
  expect(within(await bar()).getByText(`已选 ${selectAll ? 4 : 3} 张`)).toBeTruthy();
  fireEvent.click(card("outside"), { ctrlKey: true });
  await waitFor(() => expect(card("p2")).toBeNull());
  const ids = selectAll ? ["p1", "p2", "other"] : ["other", "outside"];
  expect(within(await bar()).getByText(`已选 ${ids.length} 张`)).toBeTruthy();
  fireEvent.click(within(await bar()).getByRole("button", { name: "移到回收站，Del" }));
  await waitFor(() => {
    const edit = sent("edit").at(-1) as { ids: string[]; edits: { kind: string }[] } | undefined;
    expect(edit?.edits).toEqual([{ kind: "delete" }]);
    expect(new Set(edit?.ids)).toEqual(new Set(ids));
  });
});

it("整摞只读共同标签，托盘单页恢复自己的标签", async () => {
  const pages = ["cover", "p1"].map((id) => workspaceCard({ id, width: 100, height: 100 }));
  const label = (name: string) => ({ id: name, name, namespace: "general", untranslated: false, hasExternal: false });
  backend(library, clean, {
    workspace_browse: () => ({
      cards: [{ ...pages[0], set: { key: "pixiv:42", pages } }],
      total: 1,
      images: 2,
      nextCursor: null,
      status: { revision: "fixture-0", libraries: [] },
    }),
    image_set_tags: () => [label("共同")],
    catalog_image_tags: (args: { imageId: string }) => ({
      image: { imageId: args.imageId, tags: [{ tag: label("单页"), origins: [] }], rejected: [] },
      identities: [],
    }),
  });
  render(<App />);
  const badge = await screen.findByRole("button", { name: "2 张" });
  fireEvent.click(card("cover"));
  expect(card("p1")).toBeNull();
  const sidebar = screen.getByRole("complementary", { name: "详情" });
  const panel = within(sidebar);
  expect(await panel.findByText("共同")).toBeTruthy();
  expect(sidebar.querySelector("img, .pw-insp-preview")).toBeNull();
  expect(panel.queryByText("单页")).toBeNull();
  fireEvent.click(badge);
  await waitFor(() => expect(card("p1")).toBeTruthy());
  fireEvent.click(card("p1"));
  expect(await panel.findByText("单页")).toBeTruthy();
  expect(sidebar.querySelector(".insp-size")?.textContent).toMatch(/\d+ × \d+/);
  expect(panel.queryByText("共同")).toBeNull();
});

it("整摞的共同标签和单图同一套排法：作者是标题，标签只写名称，仍然只读", async () => {
  const pages = ["cover", "p1"].map((id) => workspaceCard({ id, width: 100, height: 100 }));
  const label = (namespace: string, name: string) => ({
    id: name,
    name,
    namespace,
    untranslated: false,
    hasExternal: true,
  });
  const names = [label("artist", "画师甲"), label("character", "角色乙"), label("work", "作品丙")];
  let common = [label("general", "共同"), ...names];
  backend(library, clean, {
    workspace_browse: () => ({
      cards: [{ ...pages[0], set: { key: "pixiv:42", pages } }],
      total: 1,
      images: 2,
      nextCursor: null,
      status: { revision: "fixture-0", libraries: [] },
    }),
    image_set_tags: () => common,
  });
  render(<App />);
  await waitFor(() => expect(card("cover")).toBeTruthy());
  fireEvent.click(card("cover"));
  const sidebar = screen.getByRole("complementary", { name: "详情" });
  const list = (name: string) => within(sidebar).getByRole("list", { name });
  await waitFor(() => expect(list("作者").textContent).toBe("画师甲"));
  expect(list("作者").querySelector(".is-title")).toBeTruthy();
  expect(list("角色").textContent).toBe("角色乙");
  expect(list("作品").textContent).toBe("作品丙");
  expect(list("每张都有").textContent).toBe("共同");
  // 只读：没有按钮、输入框和可聚焦的标签；也没有单图才有的尺寸、来源、备注与文件信息。
  expect(
    sidebar.querySelector(".selection :is(button, input, textarea, [tabindex], img, dl.is-tray, details)"),
  ).toBeNull();

  // 只有作者、角色、作品是共同的：上面已经写了，不再说没有共同标签。
  common = names;
  await emit("state-changed", { topics: ["library-images"] });
  await waitFor(() => expect(within(sidebar).queryByText("共同")).toBeNull());
  expect(list("作者").textContent).toBe("画师甲");
  expect(within(sidebar).queryByText("暂无共同标签")).toBeNull();
});

it("切换图集时忽略迟到的共同标签，空交集显示空状态", async () => {
  const cards = ["first", "second"].map((id) => {
    const pages = [id, id + "-page"].map((key) => workspaceCard({ id: key, width: 100, height: 100 }));
    return { ...pages[0], set: { key: id, pages } };
  });
  const late = Promise.withResolvers<unknown[]>();
  backend(library, clean, {
    workspace_browse: () => ({
      cards,
      total: 2,
      images: 4,
      nextCursor: null,
      status: { revision: "fixture-0", libraries: [] },
    }),
    image_set_tags: ({ setKey }: { setKey: string }) => (setKey === "first" ? late.promise : []),
  });
  render(<App />);
  await waitFor(() => expect(card("first")).toBeTruthy());
  fireEvent.click(card("first"));
  await waitFor(() => expect(sent("image_set_tags")).toHaveLength(1));
  fireEvent.click(card("second"));
  expect(await screen.findByText("暂无共同标签")).toBeTruthy();
  late.resolve([{ id: "old", name: "旧标签", namespace: "general" }]);
  await late.promise;
  expect(screen.queryByText("旧标签")).toBeNull();
  expect(screen.getByText("暂无共同标签")).toBeTruthy();
});

it("参考组多时，右键“加入参考组…”打开可查找的名单，选中后加入并把焦点交回图片", async () => {
  const cards = [workspaceCard({ id: "a", width: 100, height: 100 })];
  backend(library, clean, {
    workspace_browse: () => ({
      cards,
      total: 1,
      images: 1,
      nextCursor: null,
      status: { revision: "fixture-0", libraries: [] },
    }),
    reference_groups: () =>
      Array.from({ length: 9 }, (_, i) => ({
        id: `g${i}`,
        name: `参考组 ${i}`,
        memberCount: i,
        libraryIds: ["L1"],
        createdAt: 0,
        updatedAt: 0,
        problem: null,
      })),
    workspace_source_group: () => ({ groupId: "g7", added: 1 }),
  });
  render(<App />);
  await waitFor(() => expect(card("a")).toBeTruthy());
  card("a").focus();
  fireEvent.contextMenu(card("a"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "加入参考组…" }));
  const search = await screen.findByRole("combobox", { name: "查找参考组" });
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.change(search, { target: { value: "7" } });
  fireEvent.click(await screen.findByRole("option", { name: /参考组 7/ }));
  await waitFor(() =>
    expect(sent("workspace_source_group").at(-1)).toMatchObject({ target: { imageId: "a" }, groupId: "g7" }),
  );
  expect(screen.queryByRole("combobox", { name: "查找参考组" })).toBeNull();
  expect(document.activeElement).toBe(card("a"));
});

it.each(["outside", "topbar", "switch", "stack"])("收起后只删除图集第 1 页和旁边选中的图片（%s）", async (close) => {
  const makeCard = (id: string) => workspaceCard({ id, width: 100, height: 100 });
  const pages = ["cover", "p1", "p2"].map(makeCard);
  const second = ["second", "last"].map(makeCard);
  const cards = [
    { ...pages[0], set: { key: "first", pages } },
    makeCard("other"),
    { ...second[0], set: { key: "second", pages: second } },
  ];
  backend(library, clean, {
    workspace_browse: () => ({
      cards,
      total: cards.length,
      images: 6,
      nextCursor: null,
      status: { revision: "fixture-0", libraries: [] },
    }),
  });
  render(<App />);
  const badge = await screen.findByRole("button", { name: "3 张" });
  const adjacent = close === "stack" ? "second" : "other";
  if (close !== "outside") fireEvent.keyDown(card(adjacent), { key: " " });
  fireEvent.click(badge);
  await waitFor(() => expect(card("p1")).toBeTruthy());
  fireEvent.click(card("cover"), { ctrlKey: close !== "outside" });
  if (close === "outside") fireEvent.click(card("other"), { ctrlKey: true });
  else if (close === "switch") fireEvent.click(screen.getByRole("button", { name: "2 张" }));
  else fireEvent.pointerDown(document.querySelector(".topbar")!, { clientX: 400 });
  await waitFor(() => expect(card("p1")).toBeNull());
  fireEvent.click(within(await bar()).getByRole("button", { name: "移到回收站，Del" }));
  await waitFor(() => expect(sent("edit")).toHaveLength(1));
  const ids = close === "stack" ? ["cover", "second", "last"] : ["cover", "other"];
  expect(sent("edit")[0]).toMatchObject({ ids, edits: [{ kind: "delete" }] });
});
