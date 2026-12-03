import { useTranslation } from "react-i18next";
import { Copy, Eraser, Package, PencilLine, Star, StarOff, Trash } from "kubai-icons-react/line";
import { MenuItem, MenuSeparator } from "../ui/Menu";

/** 菜单行里与 13 px 字并排的图标（design/ui-system/icons.md）。 */
const ICON = { size: 14, strokeWidth: 1.75, trigger: "parent" } as const;

/**
 * 参考组卡片的菜单项（#592）：“⋯”与卡片的右键菜单是同一组（设计系统“图库标题的 ⋯”一行）。
 * 读不懂的参考组只能删除；危险项置底、红字。
 */
export function DeskGroupMenuItems({
  usable,
  favorite,
  onDesk,
  canPrune,
  onRename,
  onFavorite,
  onCopy,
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
          {onDesk && (
            // 菜单里用橡皮，和下面删除整组的垃圾桶分开；卡片上的按钮同一动作用垃圾桶。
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
