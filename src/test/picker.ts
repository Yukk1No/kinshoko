import { act, fireEvent, waitFor } from "@testing-library/react";

/** 点开选择浮层（src/ui/PickerPopover.tsx）的触发器，等它的列表出现。 */
async function open(trigger: HTMLElement) {
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
  return waitFor(() => {
    const list = document.querySelector<HTMLElement>(".k-picker [role=listbox]");
    if (!list) throw new Error("选择浮层没有展开");
    return list;
  });
}

const rows = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>("[role=option]")];
const nameOf = (row: HTMLElement) => row.querySelector(".k-picker-name")?.textContent ?? "";

/** 在选择浮层里选一行：`name` 对上行里的名称，或对上悬停提示里的完整路径（分得清同名的文件夹）。 */
export async function pickOption(trigger: HTMLElement, name: string) {
  const list = await open(trigger);
  const row = await waitFor(() => {
    const found = rows(list).find((r) => r.title === name) ?? rows(list).find((r) => nameOf(r) === name);
    if (!found) throw new Error(`选择浮层里没有 ${name}`);
    return found;
  });
  fireEvent.click(row);
  await act(async () => {});
}

/** 展开选择浮层读出各行名称，再按 Esc 收起。 */
export async function pickerNames(trigger: HTMLElement) {
  const list = await open(trigger);
  const names = rows(list).map(nameOf);
  fireEvent.keyDown(document.activeElement ?? list, { key: "Escape" });
  await act(async () => {});
  return names;
}

/** 展开着的选择浮层的各行：名称、是否打勾、是否不能选。 */
export function pickerRows() {
  const list = document.querySelector<HTMLElement>(".k-picker [role=listbox]");
  return list
    ? rows(list).map((r) => ({
        name: nameOf(r),
        selected: r.getAttribute("aria-selected") === "true",
        disabled: r.getAttribute("aria-disabled") === "true",
        depth: Number(r.style.getPropertyValue("--depth") || 0),
      }))
    : [];
}
