import { Fragment, useEffect, useId, useRef, useState } from "react";
import { i18n } from "../i18n/instance";
import type { InputHTMLAttributes, KeyboardEvent, MouseEvent, ReactNode, RefObject } from "react";
import { Popover } from "@base-ui/react/popover";
import { ChevronDown, Languages, Plus } from "kubai-icons-react/line";
import { Tip } from "./Tip";
import { EmptyState } from "./EmptyState";
import { isComposingKey } from "./composing";
import { ScrollArea } from "./ScrollArea";

/** 一个候选。`label` 通常用 `Highlight` 标出匹配的字；`create` 是放在最后的新建项。 */
export type ComboboxOption = {
  id: string;
  label: ReactNode;
  /** 靠别名匹配到时写在名称后面的小字（“别名 neko”）。 */
  via?: ReactNode;
  /** 未翻译：名称后加 Languages 图标。 */
  untranslated?: boolean;
  /** 靠右的读数，例如张数。 */
  meta?: ReactNode;
  /** 指示列里的图标。 */
  icon?: ReactNode;
  /** 分组名：和上一项不同时，先列一行分组名。 */
  group?: string;
  create?: boolean;
  /**
   * 行尾的小按钮（例如“排除”）。按钮不可聚焦（焦点留在输入框里），点它不选中这一行。
   * 有 `meta` 时，高亮的行用按钮换掉读数，宽度不变。
   */
  actions?: ReactNode;
};

/** 把 `text` 里与 `query` 相同的部分（不分大小写）包进 `<mark>`。 */
export function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return <>{text}</>;
  const parts: ReactNode[] = [];
  const hay = text.toLocaleLowerCase();
  let from = 0;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, from)) {
    if (at > from) parts.push(text.slice(from, at));
    parts.push(<mark key={at}>{text.slice(at, at + needle.length)}</mark>);
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

type Props<T extends ComboboxOption> = {
  value: string;
  onValueChange: (text: string) => void;
  options: T[];
  /** 选中一项（Enter 或单击）；从事件读 Alt、Ctrl 等修饰键。 */
  onSelect: (option: T, event: KeyboardEvent<HTMLInputElement> | MouseEvent<HTMLElement>) => void;
  /** 输入框的可访问名称。 */
  label: string;
  /** 有字但没有匹配时，列表第一行的提示（“没有匹配的标签”）。 */
  empty?: ReactNode;
  /** 默认高亮第一项，Enter 直接选它；自由输入的框关掉，Enter 交给 `onKeyDown`。 */
  autoHighlight?: boolean;
  /** 目的地列表：Home / End 到首末行，悬停不替回车选中一项。 */
  listNavigation?: boolean;
  /** 在空框里按退格。 */
  onBackspaceEmpty?: () => void;
  /** 先于内置按键处理；调用 `preventDefault()` 跳过内置处理。 */
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** 只渲染输入框，外框由调用方给（查找框）；列表对齐 `anchor`。 */
  bare?: boolean;
  anchor?: RefObject<HTMLElement | null>;
  /** 输入框前的 16 px 图标。 */
  leading?: ReactNode;
  /** 侧栏行内（24 高）。 */
  inline?: boolean;
  /** 列表放在输入框下方、同一个外框里（已经在浮层里的输入框），不再另浮一层。 */
  embedded?: boolean;
  invalid?: boolean;
  /**
   * 输入框右端加一个展开候选的箭头，值是它的可访问名称。用在已经有候选、但输入框里看不出来的地方。
   * 箭头不进 Tab 顺序，按下时焦点留在输入框里，单击展开或收起列表。
   */
  toggleLabel?: string;
  className?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
} & Pick<InputHTMLAttributes<HTMLInputElement>, "placeholder" | "disabled" | "autoFocus" | "id" | "onFocus" | "onBlur">;

/**
 * 带候选列表的输入框（设计系统 Combobox）：输入框 `role="combobox"`，高亮项用 `aria-activedescendant`
 * 指出，焦点始终留在输入框里。列表是 `.k-popup.k-listbox`，与输入框（或 `anchor`）同宽、下方 4 px，
 * 最多约 8 行，超出滚动。获得焦点或打字时展开；↑↓ 移动高亮，Enter 选中并收起，Esc 与 Tab 收起。
 */
export function Combobox<T extends ComboboxOption>({
  value,
  onValueChange,
  options,
  onSelect,
  label,
  empty,
  autoHighlight = true,
  listNavigation = false,
  onBackspaceEmpty,
  onKeyDown,
  bare,
  anchor,
  leading,
  inline,
  embedded,
  invalid,
  toggleLabel,
  className = "",
  inputRef,
  placeholder,
  disabled,
  autoFocus,
  id,
  onFocus,
  onBlur,
}: Props<T>) {
  const base = useId();
  const listId = `${base}-list`;
  const optionId = (i: number) => `${base}-opt-${i}`;
  const [open, setOpen] = useState(false);
  const start = autoHighlight ? 0 : -1;
  const [active, setActive] = useState(start);
  const box = useRef<HTMLDivElement>(null);
  const ownInput = useRef<HTMLInputElement>(null);
  const field = inputRef ?? ownInput;
  const list = useRef<HTMLDivElement>(null);

  // 改了字或候选换了，高亮回到第一项（或不高亮）；在渲染中比较，这一帧就不高亮旧的那项。
  const ids = options.map((o) => o.id).join("\n");
  const highlightKey = JSON.stringify([ids, start, value]);
  const [highlightFor, setHighlightFor] = useState(highlightKey);
  if (highlightFor !== highlightKey) {
    setHighlightFor(highlightKey);
    setActive(start);
  }
  const current = active >= 0 && active < options.length ? active : -1;

  // 高亮项滚进列表可见范围。
  // biome-ignore lint/correctness/useExhaustiveDependencies(optionId): 只在高亮项变了时滚动；optionId 每次渲染都是新函数（结果只取决于 useId）
  useEffect(() => {
    if (current >= 0) document.getElementById(optionId(current))?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const showEmpty = !!empty && value.trim() !== "";
  const shown = open && !disabled && (options.length > 0 || showEmpty);

  const pick = (option: T, event: KeyboardEvent<HTMLInputElement> | MouseEvent<HTMLElement>) => {
    setOpen(false);
    onSelect(option, event);
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 输入法选字时的方向键、回车和 Esc 属于输入法，不动候选。
    // Esc 照 `escapeKey` 的约定停止冒泡，外层对话框收不到；不阻止默认，让输入法取消选字。
    if (isComposingKey(event)) {
      if (event.key === "Escape") event.stopPropagation();
      return;
    }
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    const n = options.length;
    switch (event.key) {
      case "Home":
      case "End":
        if (listNavigation && shown && n && !event.shiftKey && !event.ctrlKey) {
          event.preventDefault();
          setActive(event.key === "Home" ? 0 : n - 1);
        }
        return;
      case "ArrowDown":
      case "ArrowUp": {
        if (!n) return;
        event.preventDefault();
        if (!shown) {
          setOpen(true);
          return;
        }
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive(current < 0 ? (step > 0 ? 0 : n - 1) : (current + step + n) % n);
        return;
      }
      case "Enter":
        if (shown && current >= 0) {
          event.preventDefault();
          pick(options[current], event);
        } else if (listNavigation) event.preventDefault();
        return;
      case "Escape":
        if (shown) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
        return;
      case "Tab":
        setOpen(false);
        return;
      case "Backspace":
        if (!value && onBackspaceEmpty) onBackspaceEmpty();
        return;
    }
  };

  const input = (
    <input
      ref={field}
      id={id}
      role="combobox"
      aria-label={label}
      aria-autocomplete="list"
      aria-expanded={shown}
      aria-controls={shown ? listId : undefined}
      aria-activedescendant={shown && current >= 0 ? optionId(current) : undefined}
      autoComplete="off"
      spellCheck={false}
      placeholder={placeholder}
      disabled={disabled}
      autoFocus={autoFocus}
      value={value}
      onChange={(event) => {
        onValueChange(event.target.value);
        setOpen(true);
      }}
      onKeyDown={keyDown}
      onCompositionStart={listNavigation ? () => setActive(-1) : undefined}
      onFocus={(event) => {
        setOpen(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        if (listNavigation) setActive(-1);
        setOpen(false);
        onBlur?.(event);
      }}
    />
  );

  let group: string | undefined;
  const rows = options.map((option, i) => {
    const heading = option.group !== undefined && option.group !== group ? option.group : null;
    group = option.group;
    return (
      <Fragment key={option.id}>
        {heading !== null && (
          <div className="k-section-label is-menu" role="presentation">
            {heading}
          </div>
        )}
        {option.create && (i > 0 || showEmpty) && <div className="k-sep" role="separator" />}
        <div
          id={optionId(i)}
          role="option"
          aria-selected={i === current}
          className={`k-item k-option${option.create ? " is-create" : ""}`}
          data-highlighted={i === current ? "" : undefined}
          data-kubai-trigger
          onMouseMove={listNavigation ? undefined : () => i !== current && setActive(i)}
          onClick={(event) => pick(option, event)}
        >
          <span className="k-item-ind" aria-hidden="true">
            {option.create ? <Plus size={16} trigger="parent" strokeWidth={1.75} /> : option.icon}
          </span>
          <span className="k-item-label">{option.label}</span>
          {option.untranslated && (
            <Tip label={i18n.t("tags:untranslatedFlag")}>
              <span className="k-option-flag" role="img" aria-label={i18n.t("tags:untranslatedFlag")}>
                <Languages size={14} aria-hidden="true" trigger="none" strokeWidth={1.75} />
              </span>
            </Tip>
          )}
          {option.via && <span className="k-option-via">{option.via}</span>}
          {option.meta !== undefined && option.meta !== null && <span className="k-item-meta">{option.meta}</span>}
          {option.actions && (
            <span className="k-option-acts" onClick={(event) => event.stopPropagation()}>
              {option.actions}
            </span>
          )}
        </div>
      </Fragment>
    );
  });

  // 收起时浮层还要淡出一会儿：这期间留着收起前的内容，不闪出一个空浮层。
  const content = (
    <>
      {showEmpty && options.every((o) => o.create) && (
        <div className="k-combo-empty">
          <EmptyState size="list" title={empty} />
        </div>
      )}
      {rows}
    </>
  );
  const last = useRef(content);
  if (shown) last.current = content;

  return (
    <div ref={box} className={`k-combo${bare ? " is-bare" : ""} ${bare ? className : ""}`}>
      {bare ? (
        input
      ) : (
        <div
          className={`k-input${inline ? " is-inline" : ""} ${className}`}
          data-disabled={disabled || undefined}
          data-invalid={invalid || undefined}
        >
          {leading}
          {input}
          {toggleLabel && (
            <button
              type="button"
              className="k-combo-toggle"
              tabIndex={-1}
              aria-label={toggleLabel}
              aria-expanded={shown}
              aria-controls={shown ? listId : undefined}
              disabled={disabled}
              // 焦点留在输入框里：按下就失焦的话，列表会先收起再被单击打开。
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                const wasShown = shown;
                field.current?.focus();
                setOpen(!wasShown);
              }}
            >
              <ChevronDown size={16} aria-hidden="true" trigger="none" strokeWidth={1.75} />
            </button>
          )}
        </div>
      )}
      {embedded ? (
        shown && (
          <ScrollArea lane="menu" className="k-listbox-frame">
            <div
              ref={list}
              id={listId}
              role="listbox"
              aria-label={label}
              className="k-listbox is-embedded"
              onMouseDown={(event) => event.preventDefault()}
            >
              {content}
            </div>
          </ScrollArea>
        )
      ) : (
        <Popover.Root open={shown} modal={false}>
          <Popover.Portal>
            <Popover.Positioner
              className="k-positioner is-field"
              anchor={anchor ?? box}
              side="bottom"
              align="start"
              sideOffset={4}
            >
              <Popover.Popup
                ref={list}
                id={listId}
                role="listbox"
                aria-label={label}
                className="k-popup k-listbox"
                initialFocus={false}
                finalFocus={false}
                // 点选时不让输入框失去焦点，列表不会先收起。
                onMouseDown={(event) => event.preventDefault()}
              >
                <ScrollArea lane="menu">
                  <div className="k-listbox-scroll">{shown ? content : last.current}</div>
                </ScrollArea>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}
