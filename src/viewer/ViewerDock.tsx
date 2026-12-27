import { MoreHorizontal } from "kubai-icons-react/line";
import { type ReactNode, useCallback, useLayoutEffect, useRef } from "react";

import { useTranslation } from "react-i18next";
import { Dock, type DockEntry, type DockItem } from "../ui/Dock";
import { Menu, MenuCheckboxItem, MenuItem, MenuRadioItem, MenuSeparator, MenuSubmenu } from "../ui/Menu";

type Props = {
  label: string;
  items: DockItem[];
  value: string | null;
  onSelect: (id: string, member?: string) => void;
};

const dockWidth = (items: DockItem[]) =>
  items.reduce((width, item) => width + (item === "sep" ? 1 + 2 * 5 : 32), 0) + 2 * (items.length - 1);

const isViewMode = (item: DockItem): item is DockEntry => item !== "sep" && (item.id === "fit" || item.id === "pixels");
const isDanger = (item: DockItem): item is DockEntry => item !== "sep" && item.tone === "danger";

export function ViewerDock({
  width,
  extra,
  items,
  onSelect,
  value,
  label,
  restoreDetailsFocus,
}: Props & { width: number; extra?: ReactNode; restoreDetailsFocus: () => void }) {
  const { t } = useTranslation("viewer");
  const removedFocusedButton = useRef<HTMLButtonElement | null>(null);
  const buttonRef = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement === button) removedFocusedButton.current = button;
    };
  }, []);
  const overflow: DockItem = {
    id: "overflow",
    label: t("tools.more"),
    icon: <MoreHorizontal size={19} strokeWidth={1.75} trigger="parent" />,
  };
  const detailsFromOverflow = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const fits = dockWidth(items) <= width;
  useLayoutEffect(() => {
    const removed = removedFocusedButton.current;
    removedFocusedButton.current = null;
    const restore = detailsFromOverflow.current && fits;
    detailsFromOverflow.current = false;
    if (!restore && (!removed || removed.isConnected)) return;
    if (document.activeElement !== document.body) return;
    const replacement = root.current?.querySelector<HTMLButtonElement>('[data-dock-id="overflow"] button');
    if (replacement) replacement.focus({ preventScroll: true });
    else restoreDetailsFocus();
  }, [fits, restoreDetailsFocus]);

  // Reserve active image transformations before filling the remaining slots in tool order.
  const active = (item: DockItem) =>
    item !== "sep" &&
    ((item.id === "pinVisible" && width >= 66) || ((item.id === "flip" || item.id === "grayscale") && item.pressed));
  const pinned = items.filter(active);
  let visible: DockItem[] = fits ? items : [...pinned, overflow];
  let hidden: DockItem[] = [];
  if (!fits) {
    let split = 0;
    for (let i = 0; i < items.length; i++) {
      if (items[i] === "sep" || active(items[i])) continue;
      const row = [...items.filter((item, index) => index <= i || active(item)), overflow];
      if (dockWidth(row) > width) break;
      visible = row;
      split = i + 1;
    }
    hidden = items.slice(split).filter((item) => !active(item));
  }
  const modes = hidden.filter(isViewMode);
  const danger = hidden.filter(isDanger);
  const safe = hidden.filter((item) => !isViewMode(item) && !isDanger(item));
  // 危险项移到最后单独一组；移走后空出来的分隔线不留。
  const actions = (danger.length > 0 ? [...safe, "sep" as const, ...danger] : safe)
    .filter((item, index, all) => item !== "sep" || (index === 0 ? modes.length > 0 : all[index - 1] !== "sep"))
    .map((item, index) => {
      if (item === "sep") return <MenuSeparator key={index} />;
      if (item.tray)
        return (
          <MenuSubmenu key={item.id} label={item.label} icon={item.icon} disabled={item.disabled}>
            <Menu.RadioGroup value={item.trayValue} onValueChange={(member) => onSelect(item.id, member)}>
              {item.tray.map((option) => (
                <MenuRadioItem key={option.id} value={option.id} icon={option.icon}>
                  {option.label}
                </MenuRadioItem>
              ))}
            </Menu.RadioGroup>
          </MenuSubmenu>
        );
      if (item.pressed !== undefined || item.id === "crop")
        return (
          <MenuCheckboxItem
            key={item.id}
            icon={item.icon}
            checked={item.pressed ?? value === item.id}
            disabled={item.disabled}
            kbd={item.shortcut}
            onCheckedChange={() => onSelect(item.id)}
          >
            {item.label}
          </MenuCheckboxItem>
        );
      if (item.menu)
        return (
          <MenuSubmenu
            key={item.id}
            label={item.label}
            icon={item.icon}
            disabled={item.disabled}
            width={item.menuWidth}
          >
            {item.menu}
          </MenuSubmenu>
        );
      return (
        <MenuItem
          key={item.id}
          icon={item.icon}
          kbd={item.shortcut}
          danger={item.tone === "danger"}
          disabled={item.disabled}
          onClick={() => {
            detailsFromOverflow.current = item.id === "inspector";
            onSelect(item.id);
          }}
        >
          {item.label}
        </MenuItem>
      );
    });
  overflow.menu = (
    <>
      {modes.length > 0 && (
        <Menu.RadioGroup value={value ?? ""} aria-label={label}>
          {modes.map((item) => (
            <MenuRadioItem
              key={item.id}
              value={item.id}
              icon={item.icon}
              kbd={item.shortcut}
              disabled={item.disabled}
              onClick={() => onSelect(item.id)}
            >
              {item.label}
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
      )}
      {danger.length > 0 && extra}
      {actions}
      {danger.length === 0 && extra}
    </>
  );
  return (
    <div ref={root} className="viewer-tools">
      <Dock label={label} value={value} items={visible} onSelect={onSelect} buttonRef={buttonRef} />
    </div>
  );
}
