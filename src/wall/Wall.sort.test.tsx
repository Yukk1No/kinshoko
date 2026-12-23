import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { SortSpec } from "../bindings/SortSpec";
import { fakeBackend } from "../test/backend";
import { workspacePage } from "../test/workspacePage";
import { frozenFixture } from "../workspace/frozenSelection.fixtures";
import { Wall } from "./Wall";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1121 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const baseProps = {
  workspaceScope: { kind: "all" as const },
  scope: { kind: "all" as const },
  reloadKey: 0,
  selected: new Set<string>(),
  onSelectionChange: () => {},
  onOpenImage: () => {},
  viewerOpen: false,
};

it("passes active sort to workspace_browse, resets cursor and scroll, and clears frozen selection on sort change", async () => {
  const page = workspacePage(Array.from({ length: 501 }, (_, i) => ({ id: String(i), width: 100, height: 100 })));
  const backend = fakeBackend.typed({
    workspace_browse: () => ({ ...page, cards: page.cards.slice(0, 500), nextCursor: "cursor-1" }),
    ...frozenFixture(() => Promise.resolve(page.cards)),
  });
  const onSelectionChange = vi.fn();
  const initialSort: SortSpec = { field: "filename", direction: "asc" };

  const { rerender } = render(<Wall {...baseProps} sort={initialSort} onSelectionChange={onSelectionChange} />);
  await screen.findAllByRole("img");

  await waitFor(() => expect(backend.calls("workspace_browse").length).toBeGreaterThanOrEqual(1));
  expect((backend.calls("workspace_browse")[0].args.query as { sort?: SortSpec }).sort).toEqual(initialSort);

  // Scroll down and freeze selection with Ctrl+A
  const scroller = document.querySelector<HTMLElement>(".wall")!;
  scroller.scrollTop = 1200;
  fireEvent.scroll(scroller);

  fireEvent.keyDown(document.querySelector(".wall .card")!, { key: "a", ctrlKey: true });
  await waitFor(() => expect(backend.calls("workspace_selection_freeze")).toHaveLength(1));
  expect((backend.calls("workspace_selection_freeze")[0].args.query as { sort?: SortSpec }).sort).toEqual(initialSort);

  // Switch sort -> cursor reset to null, scroll reset to 0, frozen selection cleared
  const nextSort: SortSpec = { field: "resolution", direction: "desc" };
  const callsBefore = backend.calls("workspace_browse").length;
  rerender(<Wall {...baseProps} sort={nextSort} onSelectionChange={onSelectionChange} />);

  await waitFor(() => expect(backend.calls("workspace_browse").length).toBeGreaterThan(callsBefore));
  const afterChange = backend.calls("workspace_browse").slice(callsBefore);
  const firstQuery = afterChange[0].args.query as { cursor: string | null; sort?: SortSpec };
  expect(firstQuery.cursor).toBeNull();
  expect(firstQuery.sort).toEqual(nextSort);
  expect(scroller.scrollTop).toBe(0);
  await waitFor(() => expect(onSelectionChange).toHaveBeenLastCalledWith(new Set()));
});
