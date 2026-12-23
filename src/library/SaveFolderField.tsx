import { Folder, Inbox } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { FolderNode } from "../bindings/FolderNode";
import { PickerField } from "../ui/PickerField";
import type { PickerItem } from "../ui/PickerPopover";
import { folderItems } from "./SelectionFolderPicker";

/** 选择浮层里“未归类”那一行的 id；文件夹 id 不会是这个值。 */
const UNASSIGNED = "\u0000unassigned";

/**
 * 保存位置里的“文件夹”：选择字段，未归类在最上，下面按侧栏的顺序与缩进列出文件夹树。
 * 原来的文件夹不在了时，顶上多一行不能选的“这个文件夹不在了”。
 */
export function SaveFolderField({
  folderId,
  folders,
  paths,
  disabled,
  onChange,
}: {
  folderId: string | null;
  folders: FolderNode[];
  /** 每个文件夹带上级的完整路径，触发器上写它。 */
  paths: { id: string; path: string }[];
  disabled: boolean;
  onChange: (folderId: string | null) => void;
}) {
  const { t } = useTranslation("common", { keyPrefix: "saveDestination" });
  const path = paths.find((f) => f.id === folderId)?.path;
  const gone = folderId !== null && path === undefined;
  const tree = folderItems(folders).map(({ count: _count, ...item }) => item);
  const items: PickerItem[] = [
    ...(gone ? [{ id: folderId, label: t("folderGone"), disabled: true }] : []),
    {
      id: UNASSIGNED,
      label: t("unassigned"),
      icon: <Inbox size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />,
      divider: tree.length > 0,
    },
    ...tree,
  ];
  return (
    <PickerField
      label={t("folder")}
      icon={<Folder size={16} aria-hidden="true" trigger="none" strokeWidth={1.75} />}
      shown={folderId === null ? t("unassigned") : (path ?? t("folderGone"))}
      items={items}
      value={folderId ?? UNASSIGNED}
      onChoose={(id) => onChange(id === UNASSIGNED ? null : id)}
      searchLabel={t("findFolder")}
      empty={t("folderNotFound")}
      disabled={disabled}
    />
  );
}
