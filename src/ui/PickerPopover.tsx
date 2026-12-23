import {
  Fragment,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Popover } from "@base-ui/react/popover";
import { Check, Search } from "kubai-icons-react/line";
import { escapeKey } from "../keymap/escape";
import { isComposingKey } from "./composing";
import { ScrollArea } from "./ScrollArea";

/** 选择浮层里的一行。`depth` 是树里的层级（0 起），`path` 是带上级的完整路径，查找与悬停提示用它。 */
export type PickerItem = {
  id: string;
  label: string;
  depth?: number;
  /** 行首 16 px 图标（文件夹、智能文件夹、图库）。 */
  icon?: ReactNode;
  /** 右对齐的等宽读数（张数）；还没读到时传 null，不给时不占位。 */
  count?: number | null;
  path?: string;
  /** 名称下面的次要小字，只在要分得清同名项（两个同名图库的位置）或说明状态（未连接）时给。 */
  detail?: string;
  /** 悬停看到的完整文字；不给时用 `path`。 */
  tip?: string;
  /** 另外能查到这一行的名称（原名、别名）。 */
  keywords?: string[];
  disabled?: boolean;
  /** 不能选时悬停看到的原因。 */
  reason?: string;
  /** 这一行之后画一条分隔线（顶上的“整个图库”与下面的树分开）。 */
  divider?: boolean;
};

/** 名单有这么多项时，顶上自动出现查找框。 */
export const PICKER_SEARCH_FROM = 8;

const move = (items: PickerItem[], from: number, step: 1 | -1) => {
  for (let i = from + step; i >= 0 && i < items.length; i += step) if (!items[i]!.disabled) return i;
  return from;
};
const firstEnabled = (items: PickerItem[]) => items.findIndex((item) => !item.disabled);
const lastEnabled = (items: PickerItem[]) => items.findLastIndex((item) => !item.disabled);

/**
 * 统一的多选项 / 树形选择浮层（design/ui-system/components.md「选择浮层」）：长名单（文件夹、图库、范围）从一个干净的
 * 触发器展开到这里，不铺成右键菜单。
 *
 * - 限高 `min(360px, 60vh)`，四边离窗口至少 12 px；名单在滚动区里，查找框与底部注脚留在原处不滚。
 * - 满 8 项时顶上出现无框的查找框，按名称、完整路径与 `keywords` 过滤；过滤时不缩进，行尾写上级路径。
 * - 树形缩进每层 16 px，配极淡的竖向引导线；行首是勾，选中的那一行打勾。右侧是右对齐的等宽张数。
 * - 焦点在查找框（或没有查找框时在列表）上，上下键、Home、End 换高亮行，回车选中，Esc 收起（`escapeKey`）。
 * - `destination`（加入文件夹这类会写入的去处）更谨慎：打开时不高亮，指针经过不改回车的目标，只有刚输入时就唯一的
 *   匹配才默认高亮；名单重读后放下高亮，不让回车落到挪了位置的行上。
 *
 * 开合由调用方管：`open` 为真时挂在 `anchor` 上；`onClose(restore)` 里 `restore` 为真时把焦点交回触发器。
 * 开着时再按触发器，收起只由它随后的那一下点击来做，这里不抢先收起。这时焦点已经在触发器上，Esc 也归浮层：
 * 触发器由调用方画，不是 Base UI 的 Trigger，不接住的话 Esc 会冒到外层对话框，两层一起关。
 */
export function PickerPopover({
  open,
  anchor,
  label,
  items,
  value,
  onChoose,
  onClose,
  search,
  searchLabel,
  empty,
  note,
  side = "bottom",
  align = "start",
  offset = 6,
  destination = false,
  className = "",
}: {
  open: boolean;
  anchor: HTMLElement | null;
  label: string;
  items: PickerItem[];
  /** 选中的那一行（打勾）；没有时为 null。 */
  value: string | null;
  onChoose: (id: string) => void;
  onClose: (restore: boolean) => void;
  /** 不给时按项数自动决定（`PICKER_SEARCH_FROM`）。 */
  search?: boolean;
  searchLabel: string;
  /** 查不到时那一行。 */
  empty: ReactNode;
  /** 底部的轻注脚。 */
  note?: ReactNode;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  /** 离触发按钮的距离；触发按钮在一条有内边距的浮条里时，加上那段内边距，浮层不压住浮条。 */
  offset?: number;
  /** 写入去处的名单：见上面。 */
  destination?: boolean;
  className?: string;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  // 已经在查的时候名单缩短了，查找框也留着，不在画师打字时消失。
  const searching = search ?? (items.length >= PICKER_SEARCH_FROM || query !== "");
  const needle = query.trim().toLocaleLowerCase();
  const shown = useMemo(
    () =>
      needle
        ? items.filter((item) =>
            [item.label, item.path ?? "", ...(item.keywords ?? [])].some((text) =>
              text.toLocaleLowerCase().includes(needle),
            ),
          )
        : items,
    [items, needle],
  );
  const chosen = shown.findIndex((item) => item.id === value && !item.disabled);
  const [active, setActive] = useState(-1);
  const at = active >= 0 && active < shown.length && !shown[active]!.disabled ? active : -1;

  // 每次打开都从空的查找框开始。
  useLayoutEffect(() => {
    if (open) setQuery("");
  }, [open]);

  // 打开时高亮选中的那一行，查找词变了高亮第一行可选的；去处名单只在唯一匹配时高亮，名单重读后放下。
  // 名单的身份连同能查到它的文字：改名、移动后 id 顺序不变，过滤结果也会挪位，要当作重读。
  const listKey = items
    .map((item) =>
      [item.id, item.label, item.path ?? "", ...(item.keywords ?? []), item.disabled ? "x" : ""].join("\t"),
    )
    .join("\n");
  const lastList = useRef(listKey);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在开合、查找词与名单变化时重定高亮
  useLayoutEffect(() => {
    const reloaded = lastList.current !== listKey;
    lastList.current = listKey;
    if (!open) return;
    const enabled = shown.filter((item) => !item.disabled);
    if (destination) setActive(needle && !reloaded && enabled.length === 1 ? shown.indexOf(enabled[0]!) : -1);
    else setActive(needle ? firstEnabled(shown) : chosen >= 0 ? chosen : firstEnabled(shown));
  }, [open, needle, listKey]);

  // 高亮的行留在看得见的地方（含刚打开时选中的那一行）。
  useLayoutEffect(() => {
    if (at < 0) return;
    list.current?.querySelector<HTMLElement>(`[data-index="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (escapeKey(event)) {
      onClose(true);
      return;
    }
    if (isComposingKey(event)) return;
    const next =
      event.key === "ArrowDown"
        ? at < 0
          ? firstEnabled(shown)
          : move(shown, at, 1)
        : event.key === "ArrowUp"
          ? at < 0
            ? lastEnabled(shown)
            : move(shown, at, -1)
          : event.key === "Home"
            ? firstEnabled(shown)
            : event.key === "End"
              ? lastEnabled(shown)
              : null;
    if (next !== null) {
      event.preventDefault();
      setActive(next);
    } else if (event.key === "Enter" && at >= 0) {
      event.preventDefault();
      onChoose(shown[at]!.id);
    }
  };
  const anchorKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (escapeKey(event)) onClose(true);
  });
  useEffect(() => {
    if (!open || !anchor) return;
    const onKey = (event: globalThis.KeyboardEvent) => anchorKeyDown(event);
    anchor.addEventListener("keydown", onKey);
    return () => anchor.removeEventListener("keydown", onKey);
  }, [open, anchor]);
  const optionId = (index: number) => `${listId}-${index}`;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        if (details.event.target instanceof Node && anchor?.contains(details.event.target)) return;
        // 焦点回到触发器不算离开：按下触发器时焦点先移过去，这里抢先收起的话，随后的点击又把它打开。
        const focused = details.event instanceof FocusEvent ? details.event.relatedTarget : null;
        if (focused instanceof Node && anchor?.contains(focused)) return;
        onClose(details.reason !== "outside-press" && details.reason !== "focus-out");
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          className="k-positioner"
          anchor={anchor}
          side={side}
          align={align}
          sideOffset={offset}
          collisionPadding={12}
        >
          <Popover.Popup
            className={`k-popup k-picker ${className}`}
            aria-label={label}
            initialFocus={searching ? input : list}
            finalFocus={false}
          >
            {searching && (
              <label className="k-picker-search">
                <Search size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
                <input
                  ref={input}
                  role="combobox"
                  aria-label={searchLabel}
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-activedescendant={at >= 0 ? optionId(at) : undefined}
                  aria-autocomplete="list"
                  placeholder={searchLabel}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  // 去处名单：开始选字就放下旧高亮，选完的字再决定。
                  onCompositionStart={() => destination && setActive(-1)}
                  onKeyDown={keyDown}
                />
              </label>
            )}
            <ScrollArea lane="menu" className="k-picker-scroll">
              <div
                ref={list}
                id={listId}
                role="listbox"
                aria-label={label}
                className="k-picker-list"
                tabIndex={searching ? -1 : 0}
                aria-activedescendant={!searching && at >= 0 ? optionId(at) : undefined}
                onKeyDown={searching ? undefined : keyDown}
                // 点选时焦点留在查找框里。
                onMouseDown={(event) => event.preventDefault()}
              >
                {shown.length === 0 && (
                  <div className="k-picker-empty" role="presentation">
                    {empty}
                  </div>
                )}
                {shown.map((item, index) => {
                  // 过滤时不缩进，名称后面写上级路径，分得清同名的文件夹。
                  const parent =
                    needle && item.path && item.path.endsWith(item.label) && item.path !== item.label
                      ? item.path.slice(0, -item.label.length).replace(/\s*\/\s*$/, "")
                      : null;
                  return (
                    <Fragment key={item.id}>
                      <div
                        id={optionId(index)}
                        role="option"
                        aria-selected={item.id === value}
                        aria-disabled={item.disabled || undefined}
                        data-index={index}
                        data-value={item.id}
                        data-highlighted={index === at ? "" : undefined}
                        className={destination ? "k-picker-row is-hoverable" : "k-picker-row"}
                        style={{ "--depth": needle ? 0 : (item.depth ?? 0) } as CSSProperties}
                        title={item.disabled ? item.reason : (item.tip ?? item.path)}
                        onPointerMove={() => !destination && !item.disabled && index !== at && setActive(index)}
                        onClick={() => !item.disabled && onChoose(item.id)}
                      >
                        <span className="k-picker-check" aria-hidden="true">
                          {item.id === value && <Check size={14} strokeWidth={2} trigger="none" />}
                        </span>
                        {item.icon && (
                          <span className="k-picker-icon" aria-hidden="true">
                            {item.icon}
                          </span>
                        )}
                        <span className="k-picker-label">
                          <span className="k-name k-picker-name">{item.label}</span>
                          {parent && <span className="k-name k-picker-path">{parent}</span>}
                          {item.detail && <span className="k-name k-picker-detail">{item.detail}</span>}
                        </span>
                        {item.count !== undefined && (
                          <span className="k-picker-count">{item.count === null ? "…" : item.count}</span>
                        )}
                      </div>
                      {item.divider && !needle && <div className="k-picker-sep" role="separator" />}
                    </Fragment>
                  );
                })}
              </div>
            </ScrollArea>
            {note && <p className="k-description k-picker-note">{note}</p>}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
