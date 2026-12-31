import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { useState } from "react";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import { fakeBackend } from "../test/backend";
import { workspaceCard } from "../test/workspacePage";
import { Wall } from "./Wall";

// 图片墙四角的分工（design/ui-system/corner-marks.md）：左上张数，右上只管选中的勾，左下在几个图库。
let adult = new Set<string>();
const twoLibraries = (id: string): WorkspaceCard => ({
  ...workspaceCard({ id, width: 100, height: 120, adult: adult.has(id) }),
  sources: ["L1", "L2"].map((libraryId) => ({
    libraryId,
    libraryName: libraryId,
    imageId: id,
    unavailable: null,
    matches: true,
    deleted: false,
  })),
});

beforeEach(() => {
  localStorage.clear();
  adult = new Set();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  browseStack(3);
});

function browseStack(count: number) {
  fakeBackend.typed({
    workspace_browse: () => ({
      cards: [
        twoLibraries("a"),
        {
          ...twoLibraries("p0"),
          set: { key: "pixiv:9", pages: Array.from({ length: count }, (_, i) => twoLibraries(`p${i}`)) },
        },
        twoLibraries("b"),
      ],
      total: 3,
      images: count + 2,
      nextCursor: null,
      status: { revision: "r", libraries: [] },
    }),
  });
}

const onSelection = vi.fn();
const onOpen = vi.fn();
const onCommand = vi.fn();
function Harness({ safeMode = false }: { safeMode?: boolean }) {
  const [selected, setSelected] = useState(new Set<string>());
  return (
    <Wall
      workspaceScope={{ kind: "all" }}
      scope={{ kind: "all" }}
      reloadKey={0}
      selected={selected}
      stackSets
      safeMode={safeMode}
      onSelectionChange={(next) => {
        onSelection([...next]);
        setSelected(next);
      }}
      onCardCommand={onCommand}
      onOpenImage={(card) => onOpen(card.id)}
      viewerOpen={false}
    />
  );
}
const show = async (safeMode = false) => {
  onSelection.mockClear();
  onOpen.mockClear();
  onCommand.mockClear();
  const view = render(<Harness safeMode={safeMode} />);
  await screen.findAllByRole("option");
  return view;
};
const card = (id: string) => document.querySelector<HTMLElement>(`.card[data-id="${id}"]`)!;
/** 紧跟在卡片后面的标记层；没有时为 null。 */
const marks = (id: string) => {
  const next = card(id).nextElementSibling;
  return next instanceof HTMLElement && next.classList.contains("k-marks") ? next : null;
};
const corner = (id: string, at: string) => marks(id)?.querySelector(`[data-wall-badge="${at}"]`)?.firstElementChild;
const check = (id: string) => corner(id, "top-end") as HTMLElement;

it("四角固定分工：左上张数、右上勾、左下在几个图库，右下空着", async () => {
  await show();
  expect(corner("p0", "top-start")?.textContent).toBe("3");
  expect(corner("p0", "bottom-start")?.textContent).toBe("2 处");
  expect(check("p0").getAttribute("role")).toBe("checkbox");
  expect(corner("a", "top-start")).toBeUndefined();
  expect(corner("a", "bottom-end")).toBeUndefined();
});

it("安全模式遮住的卡片不渲染任何标记，张数与图库数不露在遮罩上面；放出来以后才有", async () => {
  adult = new Set(["p0"]);
  const view = await show(true);
  expect(card("p0").dataset.veiled).toBe("true");
  expect(marks("p0")).toBeNull();
  expect(document.querySelector(".card-count")).toBeNull();
  expect(document.querySelectorAll(".card-sources")).toHaveLength(2);
  // 没遮的卡片照常。
  expect(marks("a")).not.toBeNull();
  view.rerender(<Harness safeMode={false} />);
  await vi.waitFor(() => expect(corner("p0", "top-start")?.textContent).toBe("3"));
});

it("点右上的勾增减选择，不打开图；焦点落到卡片上，选了两张起画布带 data-multi", async () => {
  await show();
  const canvas = document.querySelector<HTMLElement>(".wall-canvas")!;
  fireEvent.click(check("a"));
  expect(onSelection).toHaveBeenLastCalledWith(["a"]);
  expect(check("a").getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(card("a"));
  expect(canvas.hasAttribute("data-multi")).toBe(false);

  fireEvent.click(check("b"));
  expect(new Set(onSelection.mock.lastCall![0])).toEqual(new Set(["a", "b"]));
  expect(canvas.hasAttribute("data-multi")).toBe(true);

  fireEvent.click(check("a"));
  expect(onSelection).toHaveBeenLastCalledWith(["b"]);
  expect(document.activeElement).toBe(card("b"));
  expect(check("a").getAttribute("aria-checked")).toBe("false");
  expect(canvas.hasAttribute("data-multi")).toBe(false);
  expect(onOpen).not.toHaveBeenCalled();
});

it("托盘内取消勾选时焦点留在仍选中的页", async () => {
  await show();
  fireEvent.click(corner("p0", "top-start")!);
  fireEvent.click(check("p1"));
  fireEvent.click(check("p2"));
  fireEvent.click(check("p2"));
  expect(document.activeElement).toBe(card("p1"));
  fireEvent.keyDown(document.activeElement!, { key: "p" });
  expect(onCommand).toHaveBeenCalledExactlyOnceWith("pin", [expect.objectContaining({ id: "p1" })], expect.any(Object));
});

it("取消勾选同时关闭托盘时，焦点回墙，不回到已取消选择的封面", async () => {
  await show();
  fireEvent.click(check("a"));
  fireEvent.click(corner("p0", "top-start")!);
  fireEvent.click(check("p1"));
  fireEvent.click(check("a"));
  expect(document.querySelector(".wall-tray")).toBeNull();
  expect(onSelection).toHaveBeenLastCalledWith([]);
  expect(document.activeElement).toBe(document.querySelector("[data-wall-scroller]"));
  fireEvent.keyDown(document.activeElement!, { key: "Delete" });
  expect(onCommand).not.toHaveBeenCalled();
});

it("折叠托盘时，焦点交给托盘外仍选中的卡片，跳过与封面同名的首页", async () => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 450 });
  await show();
  fireEvent.click(check("a"));
  fireEvent.click(check("b"));
  fireEvent.click(corner("p0", "top-start")!);
  fireEvent.click(check("p0"));
  const wall = document.querySelector<HTMLElement>("[data-wall-scroller]")!;
  wall.scrollTop = 0;
  fireEvent.scroll(wall);
  expect(Number.parseFloat(card("b").style.top)).toBeGreaterThan(wall.clientHeight);
  fireEvent.click(check("a"));
  expect(Number.parseFloat(card("b").style.top)).toBeLessThan(wall.clientHeight);
  expect(document.querySelector(".wall-tray")).toBeNull();
  expect(document.activeElement).toBe(card("b"));
  fireEvent.keyDown(document.activeElement!, { key: "Delete" });
  expect(onCommand).toHaveBeenCalledExactlyOnceWith(
    "trash",
    [expect.objectContaining({ id: "p0" }), expect.objectContaining({ id: "b" })],
    expect.any(Object),
  );
});

it("长托盘折叠后，等原来滚出挂载范围的选中卡重新挂载再交还焦点", async () => {
  browseStack(40);
  await show();
  fireEvent.click(check("a"));
  fireEvent.click(check("b"));
  fireEvent.click(corner("p0", "top-start")!);
  const wall = document.querySelector<HTMLElement>("[data-wall-scroller]")!;
  const canvas = screen.getByRole("listbox");
  wall.scrollTop = Number.parseFloat(canvas.style.height) - wall.clientHeight;
  fireEvent.scroll(wall);
  expect(card("a")).toBeNull();

  fireEvent.click(check("b"));
  expect(card("a").getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(card("a"));
  fireEvent.keyDown(document.activeElement!, { key: "Delete" });
  expect(onCommand).toHaveBeenCalledExactlyOnceWith(
    "trash",
    [expect.objectContaining({ id: "a" })],
    expect.any(Object),
  );
});

it("托盘开着时点外面那张的勾：先关托盘，再选中它", async () => {
  await show();
  fireEvent.click(corner("p0", "top-start")!);
  expect(document.querySelector(".wall-tray")).not.toBeNull();
  fireEvent.click(check("b"));
  expect(document.querySelector(".wall-tray")).toBeNull();
  expect(onSelection).toHaveBeenLastCalledWith(["b"]);
  expect(onOpen).not.toHaveBeenCalled();
});
