import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import { CapturePreview } from "../desktop/CapturePreview";
import { fakeBackend } from "../test/backend";
import type { DockItem } from "../ui/Dock";
import { ViewerDock } from "./ViewerDock";
import { viewerDockItems, viewerGroundItems, viewerViewItems } from "./ViewerParts";

const remove: DockItem = { id: "delete", label: "删除", icon: <svg />, tone: "danger", shortcut: "Delete" };
/** 截图大图的一排工具：删除后面还有背景。不算“更多”，放全要 42 + 42 + 34 + 34 = 152 px。 */
const captureItems: DockItem[] = [
  ...viewerViewItems(),
  "sep",
  { id: "pin", label: "钉到桌面", icon: <svg />, shortcut: "Enter" },
  { id: "copy", label: "复制", icon: <svg />, shortcut: "Ctrl+C" },
  remove,
  "sep",
  viewerGroundItems("mid", false)[0],
];

function show(items: DockItem[], width: number) {
  const onSelect = vi.fn();
  render(<ViewerDock width={width} percentage="42%" items={items} value="fit" label="查看工具" onSelect={onSelect} />);
  return onSelect;
}

const openMenu = async () => {
  fireEvent.click(screen.getByRole("button", { name: "更多工具" }));
  return screen.findByRole("menu", { name: "更多工具" });
};
/** 菜单从上到下的每一行，分隔线写成 `—`。 */
const rows = (menu: HTMLElement) =>
  [...menu.querySelectorAll(".k-item, [role='separator']")].map((row) =>
    row.matches(".k-item") ? row.querySelector(".k-item-label")!.textContent : "—",
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe("查看器“更多”菜单里的危险动作", () => {
  it("只剩更多工具时删除是红字，单独一组放在最后", async () => {
    const onSelect = show(captureItems, 0);
    const menu = await openMenu();
    expect(rows(menu)).toEqual(["水平翻转", "钉到桌面", "复制", "—", "适应窗口", "原始像素", "—", "背景", "—", "删除"]);
    const row = within(menu).getByRole("menuitem", { name: /^删除/ });
    expect(menu.querySelectorAll(".is-danger")).toHaveLength(1);
    expect(row.classList).toContain("is-danger");
    expect(row.querySelector(".k-kbd")?.textContent).toBe("Delete");
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("delete");
  });

  it("只收起删除时，菜单不以分隔线开头", async () => {
    show(captureItems, 151);
    const menu = await openMenu();
    expect(rows(menu)).toEqual(["适应窗口", "原始像素", "—", "背景", "—", "删除"]);
    expect(within(menu).getByRole("menuitem", { name: /^删除/ }).classList).toContain("is-danger");
  });

  it("危险动作自成一组时，移走后不留下相邻的分隔线", async () => {
    show([...viewerViewItems(), "sep", remove, "sep", viewerGroundItems("mid", false)[0]], 0);
    expect(rows(await openMenu())).toEqual(["水平翻转", "—", "适应窗口", "原始像素", "—", "背景", "—", "删除"]);
  });

  it("删除还放得下时留在工具条原位", async () => {
    show(captureItems, 152);
    expect(screen.getByRole("button", { name: /^删除/ }).classList).toContain("is-danger");
    expect(rows(await openMenu())).toEqual(["适应窗口", "原始像素", "—", "背景"]);
  });

  it("宽窗里先放观察、再放动作，“更多”总在末尾", () => {
    show(captureItems, 400);
    expect([...document.querySelectorAll("[data-dock-id]")].map((el) => el.getAttribute("data-dock-id"))).toEqual([
      "flip",
      "pin",
      "copy",
      "delete",
      "overflow",
    ]);
  });

  it("没有危险动作的图片页菜单，顺序与分隔照旧", async () => {
    show(viewerDockItems("mid", false), 0);
    const menu = await openMenu();
    expect(rows(menu)).toEqual([
      "水平翻转",
      "黑白预览",
      "钉住整图",
      "框选局部",
      "—",
      "适应窗口",
      "原始像素",
      "—",
      "背景",
      "显示详情",
    ]);
    expect(menu.querySelector(".is-danger")).toBeNull();
  });

  it("截图大图在窄窗里：从“更多”删除，只删一次", async () => {
    mockConvertFileSrc("windows");
    fakeBackend.typed({});
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(92);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
    const entry: CaptureEntry = {
      id: "s1",
      width: 800,
      height: 600,
      createdAt: 0,
      pinned: false,
      collected: [],
      collectionState: "uncollected",
    };
    const onDelete = vi.fn();
    const noop = () => {};
    render(
      <CapturePreview
        host={document.body}
        entry={entry}
        onBack={noop}
        onPin={noop}
        onCopy={noop}
        onDelete={onDelete}
      />,
    );
    const menu = await openMenu();
    expect(rows(menu).slice(-2)).toEqual(["—", "删除"]);
    const row = within(menu).getByRole("menuitem", { name: /^删除/ });
    expect(row.classList).toContain("is-danger");
    fireEvent.click(row);
    await waitFor(() => expect(onDelete).toHaveBeenCalledExactlyOnceWith(entry));
  });
});

describe("图片页的顶行工具", () => {
  const dock = (width: number, flipped = false, visible = false) => (
    <ViewerDock
      percentage="42%"
      width={width}
      items={viewerDockItems("mid", false, flipped, visible ? { x: 0, y: 0, width: 400, height: 300 } : null)}
      value="fit"
      label="查看工具"
      onSelect={() => {}}
    />
  );
  const order = () => [...document.querySelectorAll<HTMLElement>("[data-dock-id]")].map((el) => el.dataset.dockId);

  it("点亮水平翻转时各自保留原位，更多仍在末尾", () => {
    const { rerender } = render(dock(160));
    expect(order()).toEqual(["flip", "grayscale", "pin", "crop", "overflow"]);
    rerender(dock(118, true));
    expect(order()).toEqual(["flip", "grayscale", "pin", "crop", "overflow"]);
  });

  it("放大后能钉住可见部分，也不把旁边的按钮挤走", () => {
    const { rerender } = render(dock(400));
    const before = order();
    rerender(dock(400, false, true));
    expect(order()).toEqual(before);
  });

  it("翻转与黑白放不下两颗时一起收起，其他工具不越过它们；开着的那颗总在", () => {
    const { rerender } = render(dock(75));
    expect(order()).toEqual(["overflow"]);
    rerender(dock(76));
    expect(order()).toEqual(["flip", "grayscale", "overflow"]);
    rerender(dock(0, true));
    expect(order()).toEqual(["flip", "overflow"]);
  });
});
