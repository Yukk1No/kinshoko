import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { createRef, useState } from "react";
import { Wall, type WallHandle } from "./Wall";
import type { WallMenuTarget } from "./WallMenu";
import { MenuItem } from "../ui/Menu";
import { frozenFixture } from "../workspace/frozenSelection.fixtures";
import { workspacePage } from "../test/workspacePage";
import { fakeBackend } from "../test/backend";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  fakeBackend.typed({
    workspace_browse: () =>
      workspacePage(Array.from({ length: 6 }, (_, i) => ({ id: String(i), width: 100, height: 100 }))),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const describe = (target: WallMenuTarget) =>
  target.kind === "cards" ? `卡片 ${target.cards.map((c) => c.id).join(",")}` : "空白处";

function Harness({
  initial = [],
  onCommand,
  onSelection,
  handle,
  onPaste,
  viewerOpen = false,
}: {
  initial?: string[];
  onCommand?: (...args: unknown[]) => void;
  onSelection?: (ids: string[]) => void;
  handle?: React.Ref<WallHandle>;
  onPaste?: () => void;
  viewerOpen?: boolean;
}) {
  const [selected, setSelected] = useState(new Set(initial));
  return (
    <Wall
      ref={handle}
      workspaceScope={{ kind: "all" }}
      scope={{ kind: "all" }}
      reloadKey={0}
      selected={selected}
      onSelectionChange={(next) => {
        onSelection?.([...next]);
        setSelected(next);
      }}
      onOpenImage={() => {}}
      viewerOpen={viewerOpen}
      menu={(target) => <MenuItem>{describe(target)}</MenuItem>}
      onCardCommand={onCommand}
      onPaste={onPaste}
    />
  );
}
const card = (id: string) => document.querySelector<HTMLElement>(`.card[data-id="${id}"]`)!;

it("右键未选中的卡片：选择改为只有这一张，菜单作用于它", async () => {
  const onSelection = vi.fn();
  render(<Harness initial={["1", "2"]} onSelection={onSelection} />);
  await screen.findAllByRole("img");
  fireEvent.contextMenu(card("4"), { clientX: 30, clientY: 40 });
  expect(onSelection).toHaveBeenLastCalledWith(["4"]);
  expect(await screen.findByRole("menuitem", { name: "卡片 4" })).toBeTruthy();
  expect(card("4").getAttribute("aria-selected")).toBe("true");
  expect(card("1").getAttribute("aria-selected")).toBe("false");
});

it("右键已选中的卡片：选择不变，菜单作用于整组（按图片墙顺序）", async () => {
  const onSelection = vi.fn();
  render(<Harness initial={["3", "1", "2"]} onSelection={onSelection} />);
  await screen.findAllByRole("img");
  fireEvent.contextMenu(card("2"));
  expect(onSelection).not.toHaveBeenCalled();
  expect(await screen.findByRole("menuitem", { name: "卡片 1,2,3" })).toBeTruthy();
});

it("右键空白处：空白处菜单，选择不变", async () => {
  const onSelection = vi.fn();
  render(<Harness initial={["1"]} onSelection={onSelection} />);
  await screen.findAllByRole("img");
  fireEvent.contextMenu(document.querySelector(".wall-canvas")!);
  expect(await screen.findByRole("menuitem", { name: "空白处" })).toBeTruthy();
  expect(onSelection).not.toHaveBeenCalled();
});

it.each([
  ["菜单键", { key: "ContextMenu" }],
  ["Shift+F10", { key: "F10", shiftKey: true }],
])("%s 在聚焦的卡片上打开同一菜单", async (_, keys) => {
  render(<Harness />);
  await screen.findAllByRole("img");
  card("5").focus();
  fireEvent.keyDown(card("5"), keys);
  expect(await screen.findByRole("menuitem", { name: "卡片 5" })).toBeTruthy();
});

it("快捷键：P 钉住、F1 框选、Del 移到回收站，按右键的同一选择规则作用", async () => {
  const onCommand = vi.fn();
  render(<Harness initial={["1", "2"]} onCommand={onCommand} />);
  await screen.findAllByRole("img");
  fireEvent.keyDown(card("1"), { key: "p" });
  expect(onCommand).toHaveBeenLastCalledWith(
    "pin",
    [expect.objectContaining({ id: "1" }), expect.objectContaining({ id: "2" })],
    expect.any(Object),
  );
  fireEvent.keyDown(card("4"), { key: "Delete" });
  expect(onCommand).toHaveBeenLastCalledWith("trash", [expect.objectContaining({ id: "4" })], expect.any(Object));
  fireEvent.keyDown(card("4"), { key: "F1" });
  expect(onCommand).toHaveBeenLastCalledWith("crop", [expect.objectContaining({ id: "4" })], expect.any(Object));
});

it("Ctrl+C 复制：选中单张时作用于它；聚焦未选中的卡片时选择改为这一张（#105）", async () => {
  const onCommand = vi.fn();
  render(<Harness initial={["2"]} onCommand={onCommand} />);
  await screen.findAllByRole("img");
  fireEvent.keyDown(card("2"), { key: "c", ctrlKey: true });
  expect(onCommand).toHaveBeenLastCalledWith("copy", [expect.objectContaining({ id: "2" })], expect.any(Object));
  fireEvent.keyDown(card("4"), { key: "c", ctrlKey: true });
  expect(onCommand).toHaveBeenLastCalledWith("copy", [expect.objectContaining({ id: "4" })], expect.any(Object));
  expect(card("4").getAttribute("aria-selected")).toBe("true");
});

const check = (id: string) => document.querySelector<HTMLElement>(`[role="checkbox"][data-wall-control="${id}"]`)!;
const shortcuts = [
  ["trash", { key: "Delete" }],
  ["pin", { key: "p" }],
  ["copy", { key: "c", ctrlKey: true }],
] as const;

it.each(shortcuts)("取消勾选后 %s 只作用于剩下的卡片", async (command, keys) => {
  const onCommand = vi.fn();
  render(<Harness initial={["1", "2"]} onCommand={onCommand} />);
  await screen.findAllByRole("img");
  fireEvent.click(check("1"));
  fireEvent.keyDown(document.activeElement!, keys);
  expect(onCommand).toHaveBeenCalledExactlyOnceWith(
    command,
    [expect.objectContaining({ id: "2" })],
    expect.any(Object),
  );
  expect(document.activeElement).toBe(card("2"));

  card("1").focus();
  fireEvent.keyDown(document.activeElement!, keys);
  expect(onCommand).toHaveBeenLastCalledWith(command, [expect.objectContaining({ id: "1" })], expect.any(Object));
});

it("取消最后一项后焦点回墙，快捷键不再作用于原卡片", async () => {
  const onCommand = vi.fn();
  render(<Harness initial={["1"]} onCommand={onCommand} />);
  await screen.findAllByRole("img");
  fireEvent.click(check("1"));
  expect(document.activeElement).toBe(document.querySelector("[data-wall-scroller]"));
  for (const [, keys] of shortcuts) fireEvent.keyDown(document.activeElement!, keys);
  expect(onCommand).not.toHaveBeenCalled();
  expect(card("1").getAttribute("aria-selected")).toBe("false");
});

it.each([
  { top: 400, mounted: true },
  { top: 6000, mounted: false },
])("剩余选中卡滚出视口（挂载 $mounted）后焦点回墙，复制仍只取选中项", async ({ top, mounted }) => {
  fakeBackend.typed({
    workspace_browse: () =>
      workspacePage(Array.from({ length: 400 }, (_, i) => ({ id: String(i), width: 100, height: 100 }))),
  });
  const onCommand = vi.fn();
  render(<Harness onCommand={onCommand} />);
  await screen.findAllByRole("img");
  const wall = document.querySelector<HTMLElement>("[data-wall-scroller]")!;
  fireEvent.click(check("0"));
  const first = card("0");
  expect(Number.parseFloat(first.style.top) + Number.parseFloat(first.style.height)).toBeLessThan(top);
  wall.scrollTop = top;
  fireEvent.scroll(wall);
  expect(first.isConnected).toBe(mounted);
  const current = screen.getAllByRole("option").find((node) => Number.parseFloat(node.style.top) >= wall.scrollTop)!;
  const id = current.dataset.id!;
  fireEvent.click(check(id));
  expect(document.activeElement).toBe(current);
  fireEvent.click(check(id));
  expect(document.activeElement).toBe(wall);
  expect(wall.scrollTop).toBe(top);
  for (const [, keys] of shortcuts) fireEvent.keyDown(document.activeElement!, keys);
  expect(onCommand).toHaveBeenCalledExactlyOnceWith("copy", [expect.objectContaining({ id: "0" })], expect.any(Object));
});

it("Ctrl+C 在多选时交给调用方（由它提示一次只能复制一张）", async () => {
  const onCommand = vi.fn();
  render(<Harness initial={["1", "3"]} onCommand={onCommand} />);
  await screen.findAllByRole("img");
  fireEvent.keyDown(card("1"), { key: "C", ctrlKey: true });
  expect(onCommand).toHaveBeenLastCalledWith(
    "copy",
    [expect.objectContaining({ id: "1" }), expect.objectContaining({ id: "3" })],
    expect.any(Object),
  );
});

it("Ctrl+V 从剪贴板导入：主窗口里不在输入框时都可用，查看器打开时不响应（#105）", async () => {
  const onPaste = vi.fn();
  const { rerender } = render(
    <>
      <input aria-label="查找" />
      <Harness onPaste={onPaste} />
    </>,
  );
  await screen.findAllByRole("img");
  fireEvent.keyDown(document.body, { key: "v", ctrlKey: true });
  expect(onPaste).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(card("1"), { key: "v", ctrlKey: true });
  expect(onPaste).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(screen.getByRole("textbox", { name: "查找" }), { key: "v", ctrlKey: true });
  expect(onPaste).toHaveBeenCalledTimes(2);
  rerender(
    <>
      <input aria-label="查找" />
      <Harness onPaste={onPaste} viewerOpen />
    </>,
  );
  fireEvent.keyDown(document.body, { key: "v", ctrlKey: true });
  expect(onPaste).toHaveBeenCalledTimes(2);
});

it.each(["menu", "dialog", "alertdialog"])("Ctrl+V 不穿透 %s，关闭后立即恢复导入", async (role) => {
  const onPaste = vi.fn();
  render(<Harness onPaste={onPaste} />);
  await screen.findAllByRole("img");
  const overlay = render(
    <div role={role}>
      <input />
    </div>,
  );
  const paste = { key: "v", ctrlKey: true };
  expect(fireEvent.keyDown(overlay.getByRole("textbox"), paste)).toBe(true);
  fireEvent.keyDown(document.body, paste);
  expect(onPaste).not.toHaveBeenCalled();

  overlay.unmount();
  fireEvent.keyDown(document.body, paste);
  expect(onPaste).toHaveBeenCalledTimes(1);
});

it("Ctrl+A 与 selectAll 也选中未加载的图，Del 作用于完整选择", async () => {
  const ids = Array.from({ length: 501 }, (_, i) => String(i));
  const page = workspacePage(ids.map((id) => ({ id, width: 100, height: 100 })));
  const browse = vi.fn(() => ({ ...page, cards: page.cards.slice(0, 500), nextCursor: "next" }));
  const selectAll = vi.fn(() => page.cards);
  fakeBackend.typed({ workspace_browse: browse, ...frozenFixture(selectAll) });
  const onSelection = vi.fn();
  const onCommand = vi.fn();
  const handle = createRef<WallHandle>();
  render(<Harness onSelection={onSelection} handle={handle} onCommand={onCommand} />);
  await screen.findAllByRole("img");
  fireEvent.keyDown(card("0"), { key: "a", ctrlKey: true });
  await waitFor(() => expect(onSelection).toHaveBeenLastCalledWith(ids.slice(0, 500)));
  onSelection.mockClear();
  handle.current!.selectAll();
  await waitFor(() => expect(onSelection).toHaveBeenLastCalledWith(ids.slice(0, 500)));
  expect(selectAll).toHaveBeenCalledTimes(2);
  expect(browse).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(card("0"), { key: "Delete" });
  expect(onCommand).toHaveBeenLastCalledWith("trash", page.cards.slice(0, 500), expect.any(Object));
});
