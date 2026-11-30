import { MoreHorizontal } from "kubai-icons-react/line";
import { useLayoutEffect, useRef } from "react";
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
  2 * 8 + items.reduce((width, item) => width + (item === "sep" ? 1 + 2 * 5 : 40), 0) + 2 * (items.length - 1);

const isViewMode = (item: DockItem): item is DockEntry => item !== "sep" && (item.id === "fit" || item.id === "pixels");

function ToolLabel({ icon, label }: Pick<DockEntry, "icon" | "label">) {
  return (
    <span className="viewer-menu-option">
      <span className="viewer-menu-icon" aria-hidden="true">
        {icon}
      </span>
      {label}
    </span>
  );
}

export function ViewerDock({
  width,
  items,
  onSelect,
  value,
  label,
  restoreDetailsFocus,
}: Props & { width: number; restoreDetailsFocus: () => void }) {
  const { t } = useTranslation("viewer");
  const detailsFromOverflow = useRef(false);
  const fits = dockWidth(items) <= width;
  useLayoutEffect(() => {
    if (!fits || !detailsFromOverflow.current) return;
    detailsFromOverflow.current = false;
    if (document.activeElement === document.body) restoreDetailsFocus();
  }, [fits, restoreDetailsFocus]);
  if (fits) return <Dock label={label} value={value} items={items} onSelect={onSelect} />;

  const overflow: DockItem = {
    id: "overflow",
    label: t("tools.more"),
    icon: <MoreHorizontal size={19} strokeWidth={1.75} trigger="parent" />,
  };
  let split = items.length;
  let visible: DockItem[] = [overflow];
  while (split > 0) {
    split--;
    if (items[split] === "sep") continue;
    const prefix = items.slice(0, split);
    if (prefix.at(-1) === "sep") prefix.pop();
    const row = [...prefix, overflow];
    if (dockWidth(row) <= width) {
      visible = row;
      break;
    }
  }
  const hidden = items.slice(split);
  const modes = hidden.filter(isViewMode);
  const actions = hidden
    .filter((item) => !isViewMode(item))
    .map((item, index) => {
      if (item === "sep") return <MenuSeparator key={index} />;
      if (item.tray)
        return (
          <MenuSubmenu key={item.id} label={item.label} icon={item.icon} disabled={item.disabled}>
            <Menu.RadioGroup value={item.trayValue} onValueChange={(member) => onSelect(item.id, member)}>
              {item.tray.map((option) => (
                <MenuRadioItem key={option.id} value={option.id}>
                  <ToolLabel icon={option.icon} label={option.label} />
                </MenuRadioItem>
              ))}
            </Menu.RadioGroup>
          </MenuSubmenu>
        );
      if (item.pressed !== undefined || item.id === "crop")
        return (
          <MenuCheckboxItem
            key={item.id}
            checked={item.pressed ?? value === item.id}
            disabled={item.disabled}
            kbd={item.shortcut}
            onCheckedChange={() => onSelect(item.id)}
          >
            <ToolLabel icon={item.icon} label={item.label} />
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
              disabled={item.disabled}
              meta={item.shortcut && <kbd className="k-kbd">{item.shortcut}</kbd>}
              onClick={() => onSelect(item.id)}
            >
              <ToolLabel icon={item.icon} label={item.label} />
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
      )}
      {actions}
    </>
  );
  return <Dock label={label} value={value} items={visible} onSelect={onSelect} />;
}
