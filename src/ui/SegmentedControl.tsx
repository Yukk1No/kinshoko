import { useRef, type ReactNode } from "react";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useSegmentThumb } from "./segmentThumb";

export type SegmentOption<T extends string> = {
  value: T;
  /** 段里的主文字；长名称在段里省略，`title` 写全。 */
  label: ReactNode;
  /** 主文字前的 14 px 图标。 */
  icon?: ReactNode;
  /** 主文字后的弱化读数（张数），等宽数字。 */
  count?: ReactNode;
  /** 读屏名称；不给时取段里的文字。 */
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
};

/**
 * 紧凑分段滑块（design/ui-system/components.md「分段控件」）：2–3 个高频互斥的短选项。
 * 纸感档：浅暖灰无框底槽（`--seg-track`），选中段是暖白微影浮起的滑块（`--paper-2` + `--seg-lift`），
 * 滑块按选中段的位置和宽度摆，换段时滑过去。语义是单选组（Base UI RadioGroup）：Tab 进出整组，方向键在段间换选。
 * 选项要写成一句话时用 ChoiceGroup；对话框里只有一个选项时不用它，改用一枚下拉胶囊。
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
  className = "",
}: {
  value: T | null;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const group = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const index = value === null ? -1 : options.findIndex((option) => option.value === value);
  useSegmentThumb(group, thumb, index, options.length);
  return (
    <RadioGroup<T>
      ref={group}
      className={`k-seg is-paper ${className}`}
      aria-label={label}
      value={value ?? undefined}
      onValueChange={(next) => {
        if (next !== value) onChange(next);
      }}
    >
      <span ref={thumb} className="k-seg-thumb" aria-hidden="true" hidden />
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className="k-seg-item"
          aria-label={option.ariaLabel}
          title={option.title}
          data-kubai-trigger=""
        >
          {option.icon}
          <span className="k-label k-name k-seg-label">{option.label}</span>
          {option.count !== undefined && <span className="k-seg-count">{option.count}</span>}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
