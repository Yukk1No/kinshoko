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
