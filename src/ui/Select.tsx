import type { ReactNode } from "react";
import { Select as Base } from "@base-ui/react/select";
import { Check, ChevronDown } from "kubai-icons-react/line";
import { ScrollArea } from "./ScrollArea";
import { Tip } from "./Tip";

export type SelectOption<V extends string = string> = { value: V; label: ReactNode; disabled?: boolean };

/**
 * 下拉选择（设计系统 Select）：替换原生 `select`。触发器 `.k-select` 与 TextField 同高同圆角，
 * 列表是 Combobox 的 `.k-popup.k-listbox`，与触发器同宽、下方 4 px；当前值在指示列放勾。
 * `label` 是触发器的可访问名称；`icon` 是值前面的 16 px 图标。触发器与各项带 `data-value`，测试按值挑选。
 */
export function Select<V extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
  icon,
  className = "",
  tip,
  fit = false,
  onOpenChange,
}: {
  value: V;
  options: SelectOption<V>[];
  onChange: (value: V) => void;
  label: string;
  disabled?: boolean;
  icon?: ReactNode;
  className?: string;
  tip?: string;
  /** 列表按最长一项放宽，不跟触发器一样窄（触发器按当前值收窄时用，例如工具条里的筛选）。 */
  fit?: boolean;
  /** 列表打开、关上时告诉外面（例如悬停展开的卡片，列表开着时不收回）。 */
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Base.Root<V>
      value={value}
      disabled={disabled}
      items={options}
      onOpenChange={onOpenChange && ((open) => onOpenChange(open))}
      onValueChange={(next) => {
        if (next !== null && next !== value) onChange(next);
      }}
    >
      <Tip label={tip}>
        <Base.Trigger className={`k-select ${className}`} aria-label={label} data-value={value} data-kubai-trigger>
          {icon}
          <Base.Value className="k-select-value" />
          <ChevronDown size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        </Base.Trigger>
      </Tip>
      <Base.Portal>
        <Base.Positioner
          className="k-positioner is-field"
          alignItemWithTrigger={false}
          side="bottom"
          align="start"
          sideOffset={4}
        >
          <Base.Popup className={`k-popup k-select-popup${fit ? " is-fit" : ""}`}>
            <ScrollArea lane="menu">
              <Base.List className="k-listbox">
                {options.map((option) => (
                  <Base.Item
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    className="k-item k-option"
                    data-value={option.value}
                    data-kubai-trigger
                  >
                    <span className="k-item-ind" aria-hidden="true">
                      <Base.ItemIndicator>
                        <Check size={14} trigger="parent" strokeWidth={1.75} />
                      </Base.ItemIndicator>
                    </span>
                    <Base.ItemText className="k-item-label">{option.label}</Base.ItemText>
                  </Base.Item>
                ))}
              </Base.List>
            </ScrollArea>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
