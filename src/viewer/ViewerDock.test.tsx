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
/** 截图大图的一排工具：删除后面还有背景。放全要 334 px。 */
const captureItems: DockItem[] = [
  ...viewerViewItems(),
  "sep",
  { id: "pin", label: "钉到桌面", icon: <svg />, shortcut: "Enter" },
  { id: "copy", label: "复制", icon: <svg />, shortcut: "Ctrl+C" },
  remove,
  "sep",
  viewerGroundItems("mid", false)[0],
];

function show(items: DockItem[], width: number, height = 800) {
  const onSelect = vi.fn();
  render(
    <ViewerDock
      viewport={{ left: 0, top: 0, width, height, dpr: 1 }}
      items={items}
      value="fit"
      label="查看工具"
      onSelect={onSelect}
      restoreDetailsFocus={() => {}}
    />,
  );
  return onSelect;
}

const openMenu = async () => {
  fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
  return screen.findByRole("menu", { name: "更多操作" });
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
  it.each([
    { stage: "窄到只剩“更多”", width: 92, height: 800 },
    { stage: "矮到只剩“更多”", width: 1000, height: 76 },
  ])("$stage：删除是红字，单独一组放在最后", async ({ width, height }) => {
    const onSelect = show(captureItems, width, height);
    const menu = await openMenu();
    expect(rows(menu)).toEqual(["适应窗口", "原始像素", "水平翻转", "—", "钉到桌面", "复制", "—", "背景", "—", "删除"]);
    const row = within(menu).getByRole("menuitem", { name: /^删除/ });
    expect(menu.querySelectorAll(".is-danger")).toHaveLength(1);
    expect(row.classList).toContain("is-danger");
    expect(row.querySelector(".k-kbd")?.textContent).toBe("Delete");
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("delete");
  });

  it("只收起删除与背景时，菜单不以分隔线开头", async () => {
    show(captureItems, 300);
    const menu = await openMenu();
    expect(rows(menu)).toEqual(["背景", "—", "删除"]);
    expect(within(menu).getByRole("menuitem", { name: /^删除/ }).classList).toContain("is-danger");
  });

  it("危险动作自成一组时，移走后不留下相邻的分隔线", async () => {
    show([...viewerViewItems(), "sep", remove, "sep", viewerGroundItems("mid", false)[0]], 92);
    expect(rows(await openMenu())).toEqual(["适应窗口", "原始像素", "水平翻转", "—", "背景", "—", "删除"]);
  });

  it("删除还放得下时留在工具条原位", async () => {
    show(captureItems, 325);
    expect(screen.getByRole("button", { name: /^删除/ }).classList).toContain("is-danger");
    expect(rows(await openMenu())).toEqual(["背景"]);
  });

  it("宽窗里不出现“更多”，工具顺序不变", () => {
    show(captureItems, 334);
    expect(screen.queryByRole("button", { name: "更多操作" })).toBeNull();
    expect([...document.querySelectorAll("[data-dock-id]")].map((el) => el.getAttribute("data-dock-id"))).toEqual([
      "fit",
      "pixels",
      "flip",
      "pin",
      "copy",
      "delete",
      "ground",
    ]);
  });

  it("没有危险动作的图片页菜单，顺序与分隔照旧", async () => {
    show(viewerDockItems("mid", false), 92);
    const menu = await openMenu();
    expect(rows(menu)).toEqual([
      "适应窗口",
      "原始像素",
      "水平翻转",
      "—",
      "框选局部",
      "钉住整图",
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
