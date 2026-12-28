import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resize } from "../../test/platform";
import { SubscriptionCanvasFrame } from "../SubscriptionCanvasFrame";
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

it("一行放不放得下按量到的宽度算：字多的语言提前把筛选收起来，不挤按钮", () => {
  // 主区 1200 − 角岛及右边距 160 − 左边距与岛间距 24 − 拖窗 64 − 内边距 8 = 944。
  const wide = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(944);
  const { container } = render(
    <SubscriptionCanvasFrame
      viewerOpen={false}
      viewKey="artists"
      top={(fit) => (
        <div className="pw-top-island">
          <DirectoryPill directory={directory} fit={fit} />
        </div>
      )}
    >
      <div />
    </SubscriptionCanvasFrame>,
  );
  const page = container.querySelector(".pw-page")!;
  const corner = container.querySelector(".pw-corner-island")!;
  let width = 1200;
  Object.defineProperty(page, "clientWidth", { get: () => width });
  Object.defineProperty(corner, "offsetWidth", { value: 152 });
  act(() => resize(page));
  expect(screen.queryByRole("button", { name: "筛选" })).toBeNull();
  wide.mockReturnValue(945);
  width -= 1;
  act(() => resize(page));
  expect(screen.getByRole("button", { name: "筛选" })).not.toBeNull();
  expect(screen.getByRole("button", { name: "订阅画师" })).not.toBeNull();
  width = 1201;
  act(() => resize(page));
  expect(screen.queryByRole("button", { name: "筛选" })).toBeNull();
  width = 400;
  act(() => resize(page));
  expect(screen.getByRole("button", { name: "画师范围" })).toBeTruthy();
});
