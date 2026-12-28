import { MoreHorizontal } from "kubai-icons-react/line";
import type { ReactNode, RefCallback } from "react";

import { useTranslation } from "react-i18next";
import { Dock, type DockEntry, type DockItem } from "../ui/Dock";
import { Menu, MenuCheckboxItem, MenuItem, MenuRadioItem, MenuSeparator, MenuSubmenu } from "../ui/Menu";

/** 一颗按钮 32 px，按钮之间 2 px；换一组多 8 px（viewer.css 的 `.viewer-tools .k-dock-sep`）。 */
const NEXT = 34;
const NEXT_GROUP = 42;

/** 只放在“更多”里：看图方式由顶行的倍率按钮切换，钉住可见部分一放大就出现，放在顶行会把旁边的按钮挤走。 */
const MENU_ONLY = new Set(["fit", "pixels", "pinVisible", "ground", "inspector"]);

const isEntry = (item: DockItem): item is DockEntry => item !== "sep";
const isLook = (item: DockEntry) => item.id === "flip" || item.id === "grayscale";
/** 开着的水平翻转、黑白预览：图看起来和原图不同，再窄也留在顶行。 */
export const isMark = (item: DockItem): item is DockEntry => isEntry(item) && isLook(item) && !!item.pressed;

/** 放不下时谁先留在顶行，数小的先留。 */
const RANK: Record<string, number> = { flip: 2, grayscale: 2, pin: 3, copy: 4, crop: 5, openOnPixiv: 6 };
const rank = (item: DockEntry) => (item.tone === "primary" ? 0 : item.tone === "danger" ? 7 : (RANK[item.id] ?? 1));

/** `width` 是留给工具的宽度，不含“更多”和开着的标记（它们总在）。翻转与黑白是一对，放不下两颗就都收起。 */
function fitTools(entries: DockEntry[], width: number): Set<DockEntry> {
  const shown = new Set(entries.filter(isMark));
  const looks = entries.filter(isLook).length;
  let left = width;
  for (const item of entries.filter((e) => !MENU_ONLY.has(e.id) && !isMark(e)).sort((a, b) => rank(a) - rank(b))) {
    const look = isLook(item);
    const joins = [...shown].some((other) => isLook(other) === look);
    const cost = joins ? NEXT : NEXT_GROUP;
    if (left < (look && !joins ? cost + NEXT * (looks - 1) : cost)) break;
    shown.add(item);
    left -= cost;
  }
  return shown;
}

/** 顶行里的查看工具：翻转与黑白一组，钉住等动作一组，最后是“更多”。放不下的都在“更多”里。 */
export function ViewerDock({
  width,
  items,
  value,
  label,
  onSelect,
  buttonRef,
  detailsInBar = false,
  zoomLevel,
  zoomItems,
  extra,
}: {
  width: number;
  items: DockItem[];
  value: string | null;
  label: string;
  onSelect: (id: string, member?: string) => void;
  buttonRef?: RefCallback<HTMLButtonElement>;
  /** 详情开关已经单独放在顶行。 */
  detailsInBar?: boolean;
  /** “更多”里看图方式上面的倍率读数、下面的放大缩小；顶行上有时不给。 */
  zoomLevel?: ReactNode;
  zoomItems?: ReactNode;
  /** 顶行放不下的翻页、只看画与返回。 */
  extra?: ReactNode;
}) {
  const { t } = useTranslation("viewer");
  const entries = items.filter(isEntry);
  const shown = fitTools(entries, width);
  const looks = entries.filter((item) => shown.has(item) && isLook(item));
  const actions = entries.filter((item) => shown.has(item) && !isLook(item));

  const row = (item: DockEntry) => {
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
        <MenuSubmenu key={item.id} label={item.label} icon={item.icon} disabled={item.disabled} width={item.menuWidth}>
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
        onClick={() => onSelect(item.id)}
      >
        {item.label}
      </MenuItem>
    );
  };

  const modes = entries.filter((item) => item.id === "fit" || item.id === "pixels");
  const settings = entries.filter((item) => item.id === "ground" || (item.id === "inspector" && !detailsInBar));
  const hidden = entries.filter(
    (item) => !shown.has(item) && !modes.includes(item) && item.id !== "ground" && item.id !== "inspector",
  );
  const danger = hidden.filter((item) => item.tone === "danger");
  const tools = hidden.filter((item) => item.tone !== "danger");
  const more: DockEntry = {
    id: "overflow",
    label: t("tools.more"),
    icon: <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />,
    menu: (
      <>
        {tools.map(row)}
        {tools.length > 0 && <MenuSeparator />}
        {zoomLevel}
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
        {zoomItems}
        {(settings.length > 0 || extra) && <MenuSeparator />}
        {settings.map(row)}
        {extra}
        {danger.length > 0 && <MenuSeparator />}
        {danger.map(row)}
      </>
    ),
  };
  const groups = [looks, actions, [more]].filter((group) => group.length > 0);
  const visible = groups.flatMap<DockItem>((group, index) => (index === 0 ? group : ["sep", ...group]));
  return (
    <div className="viewer-tools">
      <Dock label={label} value={value} items={visible} onSelect={onSelect} buttonRef={buttonRef} />
    </div>
  );
}
