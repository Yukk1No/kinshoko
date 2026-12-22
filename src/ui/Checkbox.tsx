import { createContext, useContext, type ReactNode } from "react";
import { Checkbox as Base } from "@base-ui/react/checkbox";
import { Check, Minus } from "kubai-icons-react/line";
import { Tip } from "./Tip";

/** A list's `disabled` reaches its items: Base UI's span ignores a native `<fieldset disabled>`. */
const ListDisabled = createContext(false);

/**
 * The 16 px box alone (Base UI Checkbox); design/ui-system/checkbox.md. Use `CheckItem` when it has
 * visible text; give the box alone a `label` for its accessible name.
 */
export function Checkbox({
  checked,
  onCheckedChange,
  indeterminate,
  disabled,
  label,
  id,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  indeterminate?: boolean;
  disabled?: boolean;
  label?: string;
  id?: string;
}) {
  const listDisabled = useContext(ListDisabled);
  return (
    <Base.Root
      id={id}
      className="k-checkbox"
      checked={checked}
      indeterminate={indeterminate}
      disabled={disabled || listDisabled}
      aria-label={label}
      onCheckedChange={(next) => onCheckedChange(next)}
    >
      <Base.Indicator className="k-checkbox-mark" keepMounted>
        {indeterminate ? (
          <Minus size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
        ) : (
          <Check size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
        )}
      </Base.Indicator>
    </Base.Root>
  );
}

/**
 * A box with its text: the text is the hit area (in a `CheckList`, the whole row), the box sits on the first line. `below` is the
 * row's second line, aligned with the text (a note, an inline rename field, a warning). Trailing actions sit beside the
 * label, so their buttons stay separate controls.
 */
export function CheckItem({
  checked,
  onCheckedChange,
  indeterminate,
  disabled,
  children,
  actions,
  below,
  className = "",
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  indeterminate?: boolean;
  disabled?: boolean;
  children: ReactNode;
  actions?: ReactNode;
  below?: ReactNode;
  className?: string;
}) {
  const off = useContext(ListDisabled) || disabled;
  return (
    <div className={`k-check-item ${className}`} data-disabled={off || undefined}>
      <label className="k-check-label">
        <Checkbox
          checked={checked}
          onCheckedChange={onCheckedChange}
          indeterminate={indeterminate}
          disabled={disabled}
        />
        <span className="k-check-text">{children}</span>
      </label>
      {actions && <div className="k-check-actions">{actions}</div>}
      {below !== undefined && below !== null && below !== false && <div className="k-check-below">{below}</div>}
    </div>
  );
}

/** A trailing action remains reachable by keyboard even when only shown on hover. */
export function CheckAction({
  icon: Icon,
  label,
  tip = label,
  reveal = false,
  onClick,
}: {
  icon: typeof Check;
  label: string;
  tip?: string;
  reveal?: boolean;
  onClick: () => void;
}) {
  return (
    <Tip label={tip}>
      <button
        type="button"
        className={`k-icon-btn is-sm${reveal ? " is-reveal" : ""}`}
        aria-label={label}
        onClick={onClick}
      >
        <Icon size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
      </button>
    </Tip>
  );
}

/**
 * A group of `CheckItem`s under a 12 px group name (`.k-section-label`), which is the group's
 * accessible name; `hideLabel` keeps it for screen readers only. `disabled` turns off every item.
 * The items sit in one borderless tray (`.k-tray`): each is a 44 px row whose whole width toggles it,
 * up to the trailing actions.
 */
export function CheckList({
  label,
  hideLabel,
  disabled = false,
  children,
  className = "",
}: {
  label: string;
  hideLabel?: boolean;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <fieldset className={`k-checklist ${className}`} disabled={disabled}>
      <legend className={hideLabel ? "sr-only" : "k-section-label"}>{label}</legend>
      <div className="k-tray">
        <ListDisabled.Provider value={disabled}>{children}</ListDisabled.Provider>
      </div>
    </fieldset>
  );
}
