import { type ReactNode, useId } from "react";

export type Choice<T extends string> = { value: T; title: ReactNode; description?: ReactNode };

/**
 * 带说明的单选（design/ui-system/components.md）：几个选项各要一句后果说明、放不进短分段时用它。
 * 一组一块托盘（`.k-tray`），一项一整行，整行可点；里面是原生单选，方向键换选、Tab 进出整组由浏览器管，
 * 强制颜色模式下回到系统外观。`value` 为 null 时一项都不选，不替画师决定。
 * 外面已有带标题的 `fieldset` 时不给 `label`，免得读屏念两遍；那个 `fieldset` 不可用时这一组跟着不可用。
 */
export function ChoiceGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label?: string;
  value: T | null;
  options: readonly Choice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <div className="k-radio-cards k-tray" role={label ? "radiogroup" : undefined} aria-label={label}>
      {options.map((option) => (
        <label key={option.value} className={`k-radio-card${option.value === value ? " is-on" : ""}`}>
          <input
            type="radio"
            name={name}
            checked={option.value === value}
            disabled={disabled}
            onChange={() => onChange(option.value)}
          />
          <span>
            <span className="k-radio-title">{option.title}</span>
            {option.description && <span className="k-radio-desc">{option.description}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}
