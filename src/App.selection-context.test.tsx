import { expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import { backend, clean, library, sent } from "./App.fixtures";
import { workspaceCard } from "./test/workspacePage";

it("全选完成后，等待期间打开的菜单整理完整选择", async () => {
  const cards = Array.from({ length: 501 }, (_, i) => workspaceCard({ id: `p${i}`, width: 100, height: 100 }));
  const pending = Promise.withResolvers<typeof cards>();
  backend(library, clean, {
    workspace_browse: () => ({
      cards: cards.slice(0, 500),
      total: cards.length,
      nextCursor: "next",
      status: { revision: "fixture-0", libraries: [] },
    }),
    workspace_select_all: () => pending.promise,
  });
  render(<App />);
  await screen.findAllByRole("img");
  const card = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  fireEvent.keyDown(card("p0"), { key: " " });
  fireEvent.click(card("p1"), { ctrlKey: true });
  fireEvent.keyDown(card("p0"), { key: "a", ctrlKey: true });
  expect(sent("workspace_select_all")).toHaveLength(1);
  fireEvent.contextMenu(card("p0"));
  expect(await screen.findByRole("menuitem", { name: /回收站.*2/ })).toBeTruthy();
  await act(() => pending.resolve(cards));
  fireEvent.click(screen.getByRole("menuitem", { name: /回收站.*501/ }));
  await waitFor(() =>
    expect(sent("workspace_edit_sources")).toMatchObject([
      { targets: cards.map(({ id }) => ({ imageId: id })), edits: [{ kind: "delete" }] },
    ]),
  );
});

it("全选后右键未选中的图集保留单张命令，只钉住封面", async () => {
  const makeCard = (id: string) => workspaceCard({ id, width: 100, height: 100 });
  const pages = ["cover", "page"].map(makeCard);
  const cards = [{ ...pages[0], set: { key: "pixiv:test", pages } }, makeCard("other")];
  backend(library, clean, {
    workspace_browse: () => ({
      cards,
      total: cards.length,
      images: 3,
      nextCursor: null,
      status: { revision: "fixture-0", libraries: [] },
    }),
    pin_reference: null,
  });
  render(<App />);
  const cover = await waitFor(() => {
    const card = document.querySelector<HTMLElement>('[data-id="cover"]');
    expect(card).toBeTruthy();
    return card!;
  });
  fireEvent.keyDown(cover, { key: "a", ctrlKey: true });
  expect(cover.getAttribute("aria-selected")).toBe("true");
  fireEvent.click(cover, { ctrlKey: true });
  expect(cover.getAttribute("aria-selected")).toBe("false");

  fireEvent.contextMenu(cover);
  const menu = within(await screen.findByRole("menu"));
  expect(menu.getByRole("menuitem", { name: /^打开/ })).toBeTruthy();
  expect(menu.getByRole("menuitem", { name: /^钉住局部/ })).toBeTruthy();
  expect(menu.getByRole("menuitem", { name: /^复制图片/ }).getAttribute("aria-disabled")).not.toBe("true");
  fireEvent.click(menu.getByRole("menuitem", { name: /^钉住整图/ }));
  await waitFor(() => expect(sent("pin_reference")).toMatchObject([{ imageId: "cover" }]));
});
