import { useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "kubai-icons-react/line";
import { PickerPopover, type PickerItem } from "./PickerPopover";
import { Tip } from "./Tip";

/**
 * 表单里的选择字段：外形同下拉（`.k-select`），点开是选择浮层（design/ui-system/components.md「选择浮层」）。
 * 触发器只写 `shown` 这一个干净的名称，不拼磁盘路径；完整路径放 `tip` 或浮层里那一行的 `detail`。
 */
export function PickerField({
  label,
  icon,
  shown,
  tip,
  items,
  value,
  onChoose,
  searchLabel,
  empty,
  disabled = false,
}: {
  label: string;
  icon: ReactNode;
  shown: string;
  tip?: string;
  items: PickerItem[];
  value: string | null;
  onChoose: (id: string) => void;
  searchLabel: string;
  empty: string;
  disabled?: boolean;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = (restore: boolean) => {
    setOpen(false);
    if (restore) anchor.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <Tip label={open ? undefined : tip} align="start">
        <button
          ref={anchor}
          type="button"
          role="combobox"
          className="k-select"
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded={open}
          data-popup-open={open ? "" : undefined}
          data-value={value ?? ""}
          disabled={disabled}
          onClick={() => setOpen((was) => !was)}
          data-kubai-trigger
        >
          {icon}
          <span className="k-select-value">{shown}</span>
          <ChevronDown size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        </button>
      </Tip>
      <PickerPopover
        open={open && !disabled}
        // 以整个字段为锚：往上开时让出字段名，不压住它。
        anchor={anchor.current?.closest<HTMLElement>(".k-field") ?? anchor.current}
        label={label}
        searchLabel={searchLabel}
        empty={empty}
        items={items}
        value={value}
        onChoose={(id) => {
          onChoose(id);
          close(true);
        }}
        onClose={close}
      />
    </>
  );
}
