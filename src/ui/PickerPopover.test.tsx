import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PickerPopover, type PickerItem } from "./PickerPopover";

afterEach(cleanup);

const tree: PickerItem[] = [
  { id: "all", label: "整个图库", count: 5, divider: true },
  { id: "a", label: "场景", depth: 0, path: "场景", count: 2 },
  { id: "a1", label: "夜景", depth: 1, path: "场景 / 夜景", count: 1 },
  { id: "b", label: "人物", depth: 0, path: "人物", count: 3, disabled: true, reason: "不能选" },
];

function show(items: PickerItem[], props: Partial<Parameters<typeof PickerPopover>[0]> = {}) {
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const onChoose = vi.fn();
  const onClose = vi.fn();
  render(
    <PickerPopover
      open
      anchor={anchor}
      label="收图范围"
      searchLabel="查找文件夹"
      empty="没有这个文件夹"
      items={items}
      value="a"
      onChoose={onChoose}
      onClose={onClose}
      {...props}
    />,
  );
  return { onChoose, onClose, list: screen.getByRole("listbox", { name: "收图范围" }) };
}

it("少于 8 项时没有查找框；选中的一行打勾，层级写在 --depth 上，张数右对齐", () => {
  const { list } = show(tree);
  expect(screen.queryByRole("combobox")).toBeNull();
  const rows = screen.getAllByRole("option");
  expect(rows.map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false"]);
  expect(rows[2]!.style.getPropertyValue("--depth")).toBe("1");
  expect(rows[1]!.querySelector(".k-picker-count")?.textContent).toBe("2");
  expect(list.querySelectorAll("[role=separator]")).toHaveLength(1);
  expect(rows[3]!.title).toBe("不能选");
});

it("打开时高亮选中的行；上下键跳过不能选的行，回车选中，Esc 收起并交还焦点", () => {
  const { list, onChoose, onClose } = show(tree);
  expect(list.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1]!.id);
  fireEvent.keyDown(list, { key: "ArrowDown" });
  fireEvent.keyDown(list, { key: "ArrowDown" });
  expect(list.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[2]!.id);
  fireEvent.keyDown(list, { key: "Enter" });
  expect(onChoose).toHaveBeenCalledWith("a1");
  fireEvent.keyDown(list, { key: "Escape" });
  expect(onClose).toHaveBeenCalledWith(true);
});

it("满 8 项出现查找框：按名称或路径过滤，过滤时不缩进，名称后写上级路径", () => {
  const many = [
    ...tree,
    ...Array.from({ length: 5 }, (_, i) => ({ id: `x${i}`, label: `草图${i}`, depth: 0, path: `草图${i}` })),
  ];
  show(many);
  const input = screen.getByRole("combobox", { name: "查找文件夹" });
  fireEvent.change(input, { target: { value: "场景 / 夜" } });
  const rows = screen.getAllByRole("option");
  expect(rows).toHaveLength(1);
  expect(rows[0]!.style.getPropertyValue("--depth")).toBe("0");
  expect(rows[0]!.querySelector(".k-picker-path")?.textContent).toBe("场景");
  fireEvent.change(input, { target: { value: "没有" } });
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  screen.getByText("没有这个文件夹");
});

it("去处名单：打开时不高亮，指针经过不改回车目标", () => {
  const { list, onChoose } = show(tree, { destination: true, value: null });
  expect(list.hasAttribute("aria-activedescendant")).toBe(false);
  fireEvent.pointerMove(screen.getAllByRole("option")[1]!);
  fireEvent.keyDown(list, { key: "Enter" });
  expect(onChoose).not.toHaveBeenCalled();
});

it("去处名单：文件夹改名后名单重读，即使 id 顺序没变也放下高亮，回车不落到挪了位置的行上", () => {
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const onChoose = vi.fn();
  const folders = (first: string) => [
    { id: "a", label: first, depth: 0, path: first },
    { id: "b", label: "夜景二", depth: 0, path: "夜景二" },
    ...Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, label: `草图${i}`, depth: 0, path: `草图${i}` })),
  ];
  const picker = (items: PickerItem[]) => (
    <PickerPopover
      open
      destination
      anchor={anchor}
      label="加入文件夹"
      searchLabel="查找文件夹"
      empty="没有这个文件夹"
      items={items}
      value={null}
      onChoose={onChoose}
      onClose={() => {}}
    />
  );
  const { rerender } = render(picker(folders("夜景一")));
  const input = screen.getByRole("combobox", { name: "查找文件夹" });
  fireEvent.change(input, { target: { value: "夜景" } });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[0]!.id);
  rerender(picker(folders("海边")));
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onChoose).not.toHaveBeenCalled();
});
