import { MoreHorizontal } from "kubai-icons-react/line";
import { useCallback, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Dock, type DockEntry, type DockItem } from "../ui/Dock";
import { Menu, MenuCheckboxItem, MenuItem, MenuRadioItem, MenuSeparator, MenuSubmenu } from "../ui/Menu";
import type { ViewerFlightAttr } from "./ViewerFlight";
import type { ViewerGeometry } from "./useViewerGeometry";

type Props = {
  label: string;
  items: DockItem[];
  value: string | null;
  onSelect: (id: string, member?: string) => void;
};

const dockWidth = (items: DockItem[]) =>
  2 * 8 + items.reduce((width, item) => width + (item === "sep" ? 1 + 2 * 5 : 40), 0) + 2 * (items.length - 1);

const isViewMode = (item: DockItem): item is DockEntry => item !== "sep" && (item.id === "fit" || item.id === "pixels");
const isDanger = (item: DockItem): item is DockEntry => item !== "sep" && item.tone === "danger";

export function ViewerDock({
  viewport,
  items,
  onSelect,
  value,
  label,
  restoreDetailsFocus,
  flight,
}: Props & { viewport: ViewerGeometry["viewport"]; restoreDetailsFocus: () => void; flight?: ViewerFlightAttr }) {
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
  const detailsFromOverflow = useRef<{ detached: boolean } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const overflowWidth = dockWidth([overflow]);
  // 方形的「更多」加底边距会碰到画面中心时，把工具收进右下角。
  const short = viewport.height > 0 && viewport.height <= 2 * (overflowWidth + 16);
  const width = short ? Math.min(viewport.width, overflowWidth) : viewport.width;
  const fits = dockWidth(items) <= width;
  const stageHasSize = width > 0 || viewport.height > 0;
  const detached = stageHasSize && width < overflowWidth;
  useLayoutEffect(() => {
    const previous = detailsFromOverflow.current;
    const removed = removedFocusedButton.current;
    removedFocusedButton.current = null;
    if (!stageHasSize) {
      detailsFromOverflow.current = null;
      return;
    }
    if (!(removed && !removed.isConnected) && (!previous || (!fits && detached === previous.detached))) return;
    detailsFromOverflow.current = null;
    if (document.activeElement !== document.body) return;
    const replacement = root.current?.querySelector<HTMLButtonElement>('[data-dock-id="overflow"] button');
    if (replacement) replacement.focus({ preventScroll: true });
    else restoreDetailsFocus();
  }, [stageHasSize, fits, detached, restoreDetailsFocus]);
  if (fits)
    return (
      <div ref={root} className="viewer-dock">
        <Dock label={label} value={value} items={items} onSelect={onSelect} buttonRef={buttonRef} />
      </div>
    );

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
            detailsFromOverflow.current = item.id === "inspector" ? { detached } : null;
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
      {actions}
    </>
  );
  const dock = <Dock label={label} value={value} items={visible} onSelect={onSelect} buttonRef={buttonRef} />;
  if (!detached)
    return (
      <div ref={root} className="viewer-dock" data-short={short || undefined}>
        {dock}
      </div>
    );

  return (
    <>
      <div className="viewer-dock" style={{ blockSize: overflowWidth }} aria-hidden="true" />
      {createPortal(
        <div
          ref={root}
          className="viewer-dock"
          data-detached=""
          data-flight={flight}
          inert={flight === "fly-in" || flight === "land" || flight === "fade-out"}
          style={{
            left: `clamp(8px, ${viewport.left}px, calc(100% - ${overflowWidth + 8}px))`,
            bottom: `max(8px, calc(100% - ${viewport.top + viewport.height - 16}px))`,
          }}
        >
          {dock}
        </div>,
        document.body,
      )}
    </>
  );
}
