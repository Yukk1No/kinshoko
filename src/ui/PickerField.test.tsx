import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Folder } from "kubai-icons-react/line";
import { DialogShell } from "./DialogShell";
import { PickerField } from "./PickerField";

afterEach(cleanup);

const items = [
  { id: "a", label: "场景" },
  { id: "b", label: "人物" },
];

/** 选择字段前面放一个别的控件：打开时焦点停在它上面，和读屏、语音控制直接“按下”字段一样。 */
function show() {
  render(
    <>
      <button type="button">别处</button>
      <PickerField
        label="文件夹"
        icon={<Folder size={16} trigger="none" />}
        shown="场景"
        items={items}
        value="a"
        onChoose={() => {}}
        searchLabel="查找文件夹"
        empty="没有这个文件夹"
      />
    </>,
  );
  return { field: screen.getByRole("combobox", { name: "文件夹" }), other: screen.getByText("别处") };
}

const settle = () => act(() => new Promise((done) => setTimeout(done, 50)));

/** 鼠标按一下：按下时焦点先移过去，松开才有点击。 */
async function press(target: HTMLElement) {
  fireEvent.pointerDown(target, { pointerType: "mouse", button: 0 });
  fireEvent.mouseDown(target);
  act(() => target.focus());
  await settle();
  fireEvent.pointerUp(target, { pointerType: "mouse", button: 0 });
  fireEvent.mouseUp(target);
  fireEvent.click(target);
  await settle();
}

it("名单不经焦点打开后，再按字段只收起，不会先收起又打开", async () => {
  const { field, other } = show();
  act(() => other.focus());
  fireEvent.click(field);
  const list = await screen.findByRole("listbox", { name: "文件夹" });
  await waitFor(() => expect(document.activeElement).toBe(list));

  await press(field);

  expect(field.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(field);
});

it("按着字段没松开时名单不动；按别处立刻收起，焦点留在按的地方", async () => {
  const { field, other } = show();
  act(() => other.focus());
  fireEvent.click(field);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("listbox", { name: "文件夹" })));

  fireEvent.pointerDown(field, { pointerType: "mouse", button: 0 });
  act(() => field.focus());
  await settle();
  expect(field.getAttribute("aria-expanded")).toBe("true");

  await press(other);
  expect(field.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(other);
});

describe("放在对话框里", () => {
  function Host({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
    return (
      <DialogShell open purpose="form" title="导入" onOpenChange={onOpenChange}>
        <div className="k-field">
          <PickerField
            label="文件夹"
            icon={<Folder size={16} trigger="none" />}
            shown="场景"
            items={items}
            value="a"
            onChoose={() => {}}
            searchLabel="查找文件夹"
            empty="没有这个文件夹"
          />
        </div>
      </DialogShell>
    );
  }
  async function openField() {
    const onOpenChange = vi.fn();
    render(<Host onOpenChange={onOpenChange} />);
    const field = await screen.findByRole("combobox", { name: "文件夹" });
    await press(field);
    const list = await screen.findByRole("listbox", { name: "文件夹" });
    await waitFor(() => expect(document.activeElement).toBe(list));
    return { field, list, onOpenChange };
  }

  it("焦点在名单上时 Esc 只收名单，焦点回到字段；再按一次才轮到对话框", async () => {
    const { field, list, onOpenChange } = await openField();
    fireEvent.keyDown(list, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("名单开着、焦点已经回到字段上（按着没松手、Shift+Tab）时，Esc 也只收名单", async () => {
    const { field, onOpenChange } = await openField();
    fireEvent.pointerDown(field, { pointerType: "mouse", button: 0 });
    fireEvent.mouseDown(field);
    act(() => field.focus());
    await settle();
    expect(screen.getByRole("listbox", { name: "文件夹" })).toBeTruthy();
    fireEvent.keyDown(field, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
