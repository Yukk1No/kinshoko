import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { Popover } from "@base-ui/react/popover";
import { ChevronDown, FolderInput } from "kubai-icons-react/line";
import { escapeKey } from "../keymap/escape";
import { Name } from "../ui/Name";
import { ScrollArea } from "../ui/ScrollArea";
import { DeskGroupList } from "./DeskGroupList";

/**
 * 页标题就是组名，点它换组：浮层里是带封面的名单，底下“导入参考组包”。
 * 浮层自己接 Esc（`escapeKey`），一次只收这一层；里面的菜单浮层不在它的 DOM 里，那里的 Esc 只收菜单。
 */
export function DeskGroupSwitcher({
  name,
  open,
  onOpenChange,
  onImport,
  ...list
}: {
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImport: () => void;
} & Omit<ComponentProps<typeof DeskGroupList>, "home">) {
  const { t } = useTranslation("desktop");
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger className="desk-title">
        <Name>{name}</Name>
        <ChevronDown className="desk-title-chevron" size={13} strokeWidth={2} trigger="none" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        {/* 展开“更早”时只让名单滚动，浮层换到侧面会让指针落在背后的成员图上。 */}
        <Popover.Positioner
          className="k-positioner"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          collisionAvoidance={{ fallbackAxisSide: "none" }}
        >
          <Popover.Popup
            className="k-popup desk-switcher"
            aria-label={t("groups.label")}
            onKeyDown={(e) => {
              if (e.target instanceof Node && e.currentTarget.contains(e.target) && escapeKey(e)) onOpenChange(false);
            }}
          >
            <ScrollArea lane="menu">
              <div className="desk-switcher-list">
                <DeskGroupList {...list} />
              </div>
            </ScrollArea>
            <div className="k-sep" />
            <button type="button" className="k-row desk-switcher-import" data-kubai-trigger onClick={onImport}>
              <span className="k-row-icon" aria-hidden="true">
                <FolderInput size={16} strokeWidth={1.75} trigger="parent" />
              </span>
              <span className="k-label">{t("groups.import")}</span>
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
