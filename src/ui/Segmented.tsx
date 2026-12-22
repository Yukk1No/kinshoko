import { useRef, type ReactNode } from "react";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { Toggle } from "@base-ui/react/toggle";
import { useSegmentThumb } from "./segmentThumb";
import { Tip } from "./Tip";

/**
 * Segmented switch (Base UI ToggleGroup, single choice) on the sunken track. `value` null means no
 * segment is chosen yet; choosing the pressed segment again keeps it (no deselect).
 *
 * `paper`: on paper surfaces (settings, dialogs, popovers) use the frameless track and lifted thumb of
 * SegmentedControl (`.k-seg.is-paper`, paper-controls.css). Semantics stay pressed buttons, for switching a view;
 * a setting's value is a radio group, so it uses SegmentedControl. Glass islands keep their own recipe.
 *
 * The chosen segment is marked by one thumb that slides from the old segment to the new one
 * (design/ui-system/visual-and-motion.md, 指示块). It is placed by measuring the chosen segment, so
 * segments may differ in width. It only slides when the choice changes: the first placement and
 * resizes land at once.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className = "",
  paper = false,
}: {
  value: T | null;
  onChange: (value: T) => void;
  label: string;
  className?: string;
  paper?: boolean;
  options: { value: T; label: ReactNode; icon?: ReactNode; disabled?: boolean; tip?: string; ariaLabel?: string }[];
}) {
  const group = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const index = value === null ? -1 : options.findIndex((option) => option.value === value);
  useSegmentThumb(group, thumb, index, options.length);

  return (
    <ToggleGroup
      ref={group}
      className={`k-seg${paper ? " is-paper" : ""} ${className}`}
      aria-label={label}
      value={value === null ? [] : [value]}
      onValueChange={(next) => {
        const picked = next[0] as T | undefined;
        if (picked !== undefined && picked !== value) onChange(picked);
      }}
    >
      <span ref={thumb} className="k-seg-thumb" aria-hidden="true" hidden />
      {options.map((option) => (
        <Tip key={option.value} label={option.tip}>
          <Toggle value={option.value} className="k-seg-item" disabled={option.disabled} aria-label={option.ariaLabel}>
            {option.icon}
            <span className="k-label">{option.label}</span>
          </Toggle>
        </Tip>
      ))}
    </ToggleGroup>
  );
}
