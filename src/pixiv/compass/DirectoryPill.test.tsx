import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setUpDock } from "./compass.fixtures";
import { DirectoryPill, type DirectoryTopControls } from "./DirectoryPill";

vi.mock("../../library/SaveDestination", async () =>
  (await import("./compassLibraries.fixtures")).saveDestinationMock(),
);

beforeEach(setUpDock);
afterEach(() => vi.restoreAllMocks());

const noop = () => {};
const view = {
  counts: { all: 607, subscribed: 5, unsubscribed: 602 },
  relation: "all",
  setRelation: noop,
  search: "",
  setSearch: noop,
  library: "",
  setLibrary: noop,
  quiet: "0",
  setQuiet: noop,
  sort: "name",
  setSort: noop,
  mode: "grid",
  setMode: noop,
  selecting: false,
  setSelecting: noop,
} as unknown as DirectoryTopControls["view"];
const directory: DirectoryTopControls = { view, sync: null, onSyncFull: noop, onCancelSync: noop, onAdd: noop };

/** 浮层只做外框：内容在 lane="menu" 的滚动区里，窗口矮到放不下时滚的是它，不是浮层。 */
function expectScrollingBody(pop: HTMLElement) {
  const area = pop.firstElementChild as HTMLElement;
  expect(pop.children).toHaveLength(1);
  expect(area.matches(".k-scroll[data-lane='menu']")).toBe(true);
  expect(area.querySelector(":scope > .pw-dir-pop-body[data-k-scroll-viewport]")).not.toBeNull();
}

it("窄时收起的筛选浮层：内容在滚动区里", () => {
  render(<DirectoryPill directory={directory} fit="compact" />);
  fireEvent.click(screen.getByRole("button", { name: "筛选" }));
  expectScrollingBody(screen.getByRole("dialog", { name: "筛选" }));
});

it("极窄时整个顶行收进一个浮层：内容在滚动区里", () => {
  render(<DirectoryPill directory={directory} fit="narrow" />);
  fireEvent.click(screen.getByRole("button", { name: "画师范围" }));
  expectScrollingBody(screen.getByRole("dialog", { name: "画师范围" }));
});
