import { MoreHorizontal } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Dock, type DockItem } from "../ui/Dock";
import { Menu, MenuItem, MenuRadioItem, MenuSeparator, MenuSubmenu } from "../ui/Menu";

type Props = {
  label: string;
  items: DockItem[];
  value: string | null;
  onSelect: (id: string, member?: string) => void;
};

const dockWidth = (items: DockItem[]) =>
  2 * 8 + items.reduce((width, item) => width + (item === "sep" ? 1 + 2 * 5 : 40), 0) + 2 * (items.length - 1);

export function ViewerDock({ width, items, onSelect, ...dock }: Props & { width: number }) {
  const { t } = useTranslation("viewer");
  if (dockWidth(items) <= width) return <Dock {...dock} items={items} onSelect={onSelect} />;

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
  overflow.menu = items.slice(split).map((item, index) => {
    if (item === "sep") return <MenuSeparator key={index} />;
    if (item.tray)
      return (
        <MenuSubmenu key={item.id} label={item.label} icon={item.icon} disabled={item.disabled}>
          <Menu.RadioGroup value={item.trayValue} onValueChange={(member) => onSelect(item.id, member)}>
            {item.tray.map((option) => (
              <MenuRadioItem key={option.id} value={option.id}>
                <span className="viewer-background-option">
                  {option.icon}
                  {option.label}
                </span>
              </MenuRadioItem>
            ))}
          </Menu.RadioGroup>
        </MenuSubmenu>
      );
    if (item.menu)
      return (
        <MenuSubmenu key={item.id} label={item.label} icon={item.icon} disabled={item.disabled} width={item.menuWidth}>
          {item.menu}
        </MenuSubmenu>
      );
    return (
      <MenuItem
        key={item.id}
        icon={item.icon}
        kbd={item.shortcut}
        disabled={item.disabled}
        onClick={() => onSelect(item.id)}
      >
        {item.label}
      </MenuItem>
    );
  });
  return <Dock {...dock} items={visible} onSelect={onSelect} />;
}
