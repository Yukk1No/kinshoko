import { useTranslation } from "react-i18next";
import { CalendarDays, Copy, Eraser, Package, PencilLine, Star, StarOff, Trash } from "kubai-icons-react/line";
import { MenuItem, MenuSeparator } from "../ui/Menu";

/** 菜单行里与 13 px 字并排的图标（design/ui-system/icons.md）。 */
const ICON = { size: 14, strokeWidth: 1.75, trigger: "parent" } as const;

/**
 * 一组参考组的菜单项（#592）：页标题下面的“⋯”、名单里一行的“⋯”与右键菜单是同一组。“按天分开”与
 * “移出不在桌面上的”只在桌面上那组；读不懂的参考组只能删除；危险项置底、红字。
 */
export function DeskGroupMenuItems({
  usable,
  favorite,
  onDesk,
  canPrune,
  onRename,
  onFavorite,
  onCopy,
  onDays,
  onPrune,
  onExport,
  onDelete,
}: {
  usable: boolean;
  favorite: boolean;
  onDesk: boolean;
  canPrune: boolean;
  onRename: () => void;
  onFavorite: (favorite: boolean) => void;
  onCopy: () => void;
  /** 跨多天的组才有“按天分开”；只有一天时不给。 */
  onDays: (() => void) | undefined;
  onPrune: () => void;
  onExport: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation("desktop");
  return (
    <>
      {usable && (
        <>
          <MenuItem icon={<PencilLine {...ICON} />} onClick={onRename}>
            {t("groups.rename")}
          </MenuItem>
          <MenuItem icon={favorite ? <StarOff {...ICON} /> : <Star {...ICON} />} onClick={() => onFavorite(!favorite)}>
            {t(favorite ? "deskPanel.unfavorite" : "deskPanel.favorite")}
          </MenuItem>
          <MenuItem icon={<Copy {...ICON} />} onClick={onCopy}>
            {t("deskPanel.copy")}
          </MenuItem>
          {onDays && (
            <MenuItem icon={<CalendarDays {...ICON} />} onClick={onDays}>
              {t("deskPanel.byDay")}
            </MenuItem>
          )}
          {onDesk && (
            // 用橡皮，和下面删除整组的垃圾桶分开。
            <MenuItem icon={<Eraser {...ICON} />} disabled={!canPrune} onClick={onPrune}>
              {t("deskPanel.prune")}
            </MenuItem>
          )}
          <MenuItem icon={<Package {...ICON} />} onClick={onExport}>
            {t("groups.export")}
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      <MenuItem icon={<Trash {...ICON} />} danger onClick={onDelete}>
        {t("groups.delete")}
      </MenuItem>
    </>
  );
}
