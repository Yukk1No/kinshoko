import { expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
