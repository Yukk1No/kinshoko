import { escapeKey } from "../keymap/escape";
import { useState, type KeyboardEvent } from "react";
import { isComposingKey } from "./composing";

export function nameEditKey(e: KeyboardEvent<HTMLInputElement>) {
  if (escapeKey(e, e.currentTarget)) return "cancel";
  if (e.key !== "Enter" || e.defaultPrevented || isComposingKey(e)) return null;
  e.preventDefault();
  e.stopPropagation();
  return "confirm";
}

/** 只在文本框里按 Enter 提交、Esc 放弃。 */
export function NameInput(props: { label: string; initial: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(props.initial);
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    const action = nameEditKey(e);
    if (action) props.onDone(action === "confirm" ? value.trim() || null : null);
  };
  return (
    <input
      className="k-input is-inline"
      aria-label={props.label}
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={key}
      onBlur={() => props.onDone(value.trim() || null)}
    />
  );
}
