import { ArrowUpDown } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { SortDirection } from "../bindings/SortDirection";
import type { SortField } from "../bindings/SortField";
import type { SortSpec } from "../bindings/SortSpec";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { isTrashScope } from "../library/trashScope";
import { Menu, MenuLabel, MenuPopup, MenuRadioItem, MenuSeparator } from "../ui/Menu";
import { Tip } from "../ui/Tip";

type MenuField = SortField | "deletedAt";

/**
 * 工作区顶栏排序菜单：支持导入时间、文件名、文件大小、分辨率四个字段与升降序切换。
 * 回收站未指定排序时默认按删除时间降序，并允许切换为其他显式排序。
 */
export function SortMenu({
  sort,
  onChange,
  scope,
}: {
  sort: SortSpec | null;
  onChange: (next: SortSpec | null) => void;
  scope: WorkspaceScope;
}) {
  const { t } = useTranslation("workspace");
  const inTrash = isTrashScope(scope);
  const activeField: MenuField = sort ? sort.field : inTrash ? "deletedAt" : "importedAt";
  const activeDirection: SortDirection = sort?.direction ?? "desc";

  const handleFieldChange = (value: unknown) => {
    const nextField = value as MenuField;
    if (nextField === "deletedAt") {
      onChange(null);
      return;
    }
    const direction: SortDirection = sort?.direction ?? "desc";
    if (!inTrash && nextField === "importedAt" && direction === "desc") {
      onChange(null);
      return;
    }
    onChange({ field: nextField, direction });
  };

  const handleDirectionChange = (value: unknown) => {
    const nextDirection = value as SortDirection;
    if (activeField === "deletedAt") return;
    if (!inTrash && activeField === "importedAt" && nextDirection === "desc") {
      onChange(null);
      return;
    }
    onChange({ field: activeField, direction: nextDirection });
  };

  return (
    <Menu.Root modal={false}>
      <Tip label={t("sort.label")}>
        <Menu.Trigger
          className="k-icon-btn"
          aria-label={t("sort.label")}
          data-active={sort !== null ? "" : undefined}
          data-kubai-trigger
        >
          <ArrowUpDown size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        </Menu.Trigger>
      </Tip>
      <MenuPopup align="end" sideOffset={8} width={180} label={t("sort.label")}>
        <MenuLabel>{t("sort.field")}</MenuLabel>
        <Menu.RadioGroup value={activeField} onValueChange={handleFieldChange}>
          {inTrash && <MenuRadioItem value="deletedAt">{t("sort.deletedAt")}</MenuRadioItem>}
          <MenuRadioItem value="importedAt">{t("sort.importedAt")}</MenuRadioItem>
          <MenuRadioItem value="filename">{t("sort.filename")}</MenuRadioItem>
          <MenuRadioItem value="fileSize">{t("sort.fileSize")}</MenuRadioItem>
          <MenuRadioItem value="resolution">{t("sort.resolution")}</MenuRadioItem>
        </Menu.RadioGroup>
        <MenuSeparator />
        <MenuLabel>{t("sort.direction")}</MenuLabel>
        <Menu.RadioGroup value={activeDirection} onValueChange={handleDirectionChange}>
          <MenuRadioItem value="desc">{t("sort.desc")}</MenuRadioItem>
          <MenuRadioItem value="asc" disabled={activeField === "deletedAt"}>
            {t("sort.asc")}
          </MenuRadioItem>
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  );
}
