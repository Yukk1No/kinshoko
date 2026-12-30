import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefCallback } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { escapeKey } from "../keymap/escape";
import { Keys } from "./Keys";
import { Menu, MenuPopup } from "./Menu";
import { useReducedMotion } from "./reducedMotion";
import { arcSpring } from "./motion";

/* A Kinshoko dock, built from the published behaviour of Arc Pro's dock (uiarc.dev/components/dock):
 * one hairline surface, 40 px slots, a shared selection tint that springs between items, a floating
 * label that glides between items with the shortcut, groups that grow a tray out of the dock, and a
 * short press dip. Springs follow Arc's open motion tokens (MIT, github.com/kuratlielia/arc-library).
 * No Arc Pro code is copied (design/ui-system/buttons-and-dock.md, Dock). */
export type DockTrayItem = { id: string; label: string; icon: ReactNode };
export type DockEntry = {
  id: string;
  label: string;
  icon: ReactNode;
  shortcut?: string;
  /** At most one `primary` per dock; `danger` turns red on hover (cancel). */
  tone?: "danger" | "primary";
  badge?: number;
  disabled?: boolean;
  /** 独立于单选 `value` 的开关激活态（如查看器的水平翻转）。 */
  pressed?: boolean;
  tray?: DockTrayItem[];
  trayValue?: string;
  /** Menu items (`MenuItem`s) that open upward from the dock when the item is clicked (#180). */
  menu?: ReactNode;
  menuWidth?: number;
  /** A second line in the floating label, e.g. why the item is disabled. */
  note?: string;
  /**
   * The item opens a popup that its page owns and anchors to it (a menu, or a panel such as the pixiv account), while
   * staying the same button: `onSelect` still runs and the item gets `aria-haspopup`.
   */
  popup?: "menu" | "dialog";
  /** Whether what the item opens (its `popup`, or a panel the page shows next to the dock) is open: `aria-expanded`. */
  expanded?: boolean;
};
export type DockItem = DockEntry | "sep";

const TIP_MARGIN = 4;
const isEntry = (item: DockItem): item is DockEntry => item !== "sep";
/** Where a tray grows from and shrinks back to: just above its button, slightly smaller (#455). */
const trayRest = { opacity: 0, y: 6, scale: 0.96 };

function clippingParent(dock: HTMLElement) {
  let clip: HTMLElement | null = dock.parentElement;
  while (clip && !/hidden|clip|auto|scroll/.test(getComputedStyle(clip).overflowX)) clip = clip.parentElement;
  return clip ?? document.documentElement;
}

/** Keep the label centred on its slot unless the clipping pane cuts it off. */
function withinClip(dock: HTMLElement, clip: HTMLElement, cell: HTMLElement, width: number) {
  const centre = cell.offsetLeft + cell.offsetWidth / 2;
  if (!width) return centre;
  const bounds = clip.getBoundingClientRect();
  const left = dock.getBoundingClientRect().left;
  const min = bounds.left - left + TIP_MARGIN + width / 2;
  const max = bounds.right - left - TIP_MARGIN - width / 2;
  return min <= max ? Math.min(max, Math.max(min, centre)) : centre;
}

/**
 * `value` marks the selected tool (shared tint). Choosing an item calls `onSelect(id)`; choosing a
 * tray member calls `onSelect(trayOwnerId, memberId)`. Keyboard: ←/→ move, Home/End jump, Enter/Space
 * run, ↑ opens a tray, Esc closes it. A `menu` item opens its menu upward instead of calling `onSelect`. Reduced motion jumps straight to the end state.
 */
export function Dock({
  items,
  value,
  onSelect,
  label: labelProp,
  className = "",
  readout,
  tone,
  buttonRef,
  current = false,
}: {
  items: DockItem[];
  value?: string | null;
  onSelect: (id: string, member?: string) => void;
  label?: string;
  className?: string;
  readout?: ReactNode;
  tone?: "dark";
  buttonRef?: RefCallback<HTMLButtonElement>;
  /** 项是去处（导航）时为 true：`value` 那一项标 `aria-current="page"`，各项不带按下状态。 */
  current?: boolean;
}) {
  const { t } = useTranslation("shell");
  const label = labelProp ?? t("dock");
  const reduced = useReducedMotion();
  const instant = { duration: 0 };
  const [hovered, setHovered] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  // The tray still on screen, including while it shrinks back; the floating label waits until it is gone.
  const [trayShown, setTrayShown] = useState<string | null>(null);
  // 在渲染中跟上：托盘打开的这一帧，浮动标签就让开。
  if (open && trayShown !== open && items.some((item) => isEntry(item) && item.id === open && item.tray))
    setTrayShown(open);
  const root = useRef<HTMLDivElement>(null);
  const [tipX, setTipX] = useState(0);
  const tipRef = useRef<HTMLDivElement>(null);
  const entries = items.filter(isEntry);
  const tip = entries.find(
    (item) => item.id === hovered && open !== hovered && trayShown !== hovered && !item.expanded,
  );
  const tipId = tip?.id;
  // The label rides over the centre of the hovered slot, measured from the real layout. At either end of a dock in a
  // narrow pane it moves inwards just far enough not to be cut off.
  // biome-ignore lint/correctness/useExhaustiveDependencies(items.length): 项数变了各格位置会变，重新量
  // biome-ignore lint/correctness/useExhaustiveDependencies(tip?.label): 换了名称（换语言）宽度会变，重新量
  // biome-ignore lint/correctness/useExhaustiveDependencies(tip?.shortcut): Shortcut and note affect the measured width.
  // biome-ignore lint/correctness/useExhaustiveDependencies(tip?.note): The disabled reason can change independently.
  useLayoutEffect(() => {
    const dock = root.current;
    const label = tipRef.current;
    if (!tipId || !dock || !label) return;
    const cell = dock.querySelector<HTMLElement>(`[data-dock-id="${tipId}"]`);
    if (!cell) return;
    const clip = clippingParent(dock);
    const measure = () => setTipX(withinClip(dock, clip, cell, label.offsetWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    observer.observe(clip);
    return () => observer.disconnect();
  }, [tipId, items.length, tip?.label, tip?.shortcut, tip?.note]);
  const focusItem = (id: string) =>
    root.current?.querySelector<HTMLElement>(`[data-dock-id="${id}"] > .k-dock-item`)?.focus();
  const run = (item: DockEntry) => {
    if (item.disabled) return;
    if (item.tray) setOpen((current) => (current === item.id ? null : item.id));
    else {
      setOpen(null);
      onSelect(item.id);
    }
  };
  const keys = (item: DockEntry) => (e: KeyboardEvent) => {
    if (open && entries.some((entry) => entry.id === open && entry.tray) && escapeKey(e, e.currentTarget))
      setOpen(null);
    const enabled = entries.filter((entry) => !entry.disabled);
    const at = enabled.findIndex((entry) => entry.id === item.id);
    const move = (to: number) => {
      e.preventDefault();
      const next = enabled[(to + enabled.length) % enabled.length];
      if (next) focusItem(next.id);
    };
    switch (e.key) {
      case "ArrowRight":
        move(at + 1);
        break;
      case "ArrowLeft":
        move(at - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(enabled.length - 1);
        break;
      case "ArrowUp":
        if (item.tray) {
          e.preventDefault();
          setOpen(item.id);
        }
        break;
    }
  };
  const controls = (item: DockEntry) => ({
    ref: buttonRef,
    "data-kubai-trigger": "",
    disabled: item.disabled,
    onFocus: () => setHovered(item.id),
    onBlur: () => setHovered((h) => (h === item.id ? null : h)),
    onKeyDown: keys(item),
  });
  return (
    <LayoutGroup id={`dock-${label}`}>
      <div
        ref={root}
        className={`k-dock${tone === "dark" ? " is-dark" : ""} ${className}`}
        role="toolbar"
        aria-label={label}
        onMouseLeave={() => setHovered(null)}
      >
        {readout && (
          <div className="k-dock-readout">
            <span className="k-label">{readout}</span>
          </div>
        )}
        {items.map((item, k) =>
          item === "sep" ? (
            <span key={`sep-${k}`} className="k-dock-sep" aria-hidden="true" />
          ) : (
            <div key={item.id} className="k-dock-cell" data-dock-id={item.id} onMouseEnter={() => setHovered(item.id)}>
              {item.menu ? (
                <Menu.Root
                  modal={false}
                  disabled={item.disabled}
                  onOpenChange={(next) => setOpen(next ? item.id : null)}
                >
                  <Menu.Trigger
                    {...controls(item)}
                    className={`k-dock-item${item.tone ? ` is-${item.tone}` : ""}`}
                    aria-label={item.label}
                  >
                    <span className="k-dock-icon">{item.icon}</span>
                  </Menu.Trigger>
                  <MenuPopup side="top" align="center" sideOffset={10} width={item.menuWidth} label={item.label}>
                    {item.menu}
                  </MenuPopup>
                </Menu.Root>
              ) : (
                <motion.button
                  {...controls(item)}
                  type="button"
                  className={`k-dock-item${item.tone ? ` is-${item.tone}` : ""}${item.expanded ? " is-open" : ""}`}
                  aria-pressed={item.tray || item.popup || current ? undefined : (item.pressed ?? value === item.id)}
                  aria-current={current && value === item.id ? "page" : undefined}
                  aria-label={
                    item.shortcut ? t("dockItem", { label: item.label, shortcut: item.shortcut }) : item.label
                  }
                  aria-haspopup={item.tray ? "true" : item.popup}
                  aria-expanded={item.tray ? open === item.id : item.expanded}
                  onClick={() => run(item)}
                  whileTap={item.disabled ? undefined : { scale: 0.9 }}
                  transition={reduced ? instant : arcSpring.snappy}
                >
                  {value === item.id ? (
                    <motion.span
                      layoutId="k-dock-sel"
                      className="k-dock-sel"
                      transition={reduced ? instant : arcSpring.morph}
                    />
                  ) : (
                    item.pressed && <span className="k-dock-sel" aria-hidden="true" />
                  )}
                  <span className="k-dock-icon">{item.icon}</span>
                  {!!item.badge && <span className="k-badge">{item.badge}</span>}
                </motion.button>
              )}
              <AnimatePresence
                onExitComplete={() => setTrayShown((shown) => (shown === item.id && open !== item.id ? null : shown))}
              >
                {item.tray && open === item.id && (
                  <motion.div
                    className="k-dock-tray"
                    role="group"
                    aria-label={item.label}
                    initial={reduced ? false : trayRest}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={reduced ? { opacity: 0, transition: instant } : { ...trayRest, transition: arcSpring.snappy }}
                    transition={reduced ? instant : arcSpring.smooth}
                    onKeyDown={(e) => {
                      if (escapeKey(e, e.currentTarget)) {
                        setOpen(null);
                        focusItem(item.id);
                      }
                    }}
                  >
                    {item.tray.map((member, i) => (
                      <motion.button
                        type="button"
                        key={member.id}
                        className="k-dock-item"
                        aria-label={member.label}
                        aria-pressed={item.trayValue === member.id}
                        onClick={() => {
                          setOpen(null);
                          onSelect(item.id, member.id);
                        }}
                        initial={reduced ? false : { opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={reduced ? instant : { ...arcSpring.snappy, delay: i * 0.035 }}
                      >
                        <span className="k-dock-icon">{member.icon}</span>
                      </motion.button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ),
        )}
        <AnimatePresence>
          {tip && (
            <motion.div
              ref={tipRef}
              layoutId={reduced ? undefined : "k-dock-tip"}
              className="k-dock-tip"
              aria-hidden="true"
              style={{ left: tipX, x: "-50%" }}
              initial={reduced ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={reduced ? instant : arcSpring.snappy}
            >
              {tip.label}
              {tip.shortcut && <Keys accelerator={tip.shortcut} />}
              {tip.note && <span className="k-dock-tip-note">{tip.note}</span>}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </LayoutGroup>
  );
}
