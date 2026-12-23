import { Folder } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { FolderNode } from "../bindings/FolderNode";
import { PickerPopover, type PickerItem } from "../ui/PickerPopover";

/** 文件夹树摊平成选择浮层的行：按侧栏顺序，带层级与完整路径；张数取整支的（与侧栏一致），读不到时取直接放着的。 */
export function folderItems(nodes: FolderNode[], counts?: Record<string, number>) {
  const items: PickerItem[] = [];
  const walk = (list: FolderNode[], depth: number, prefix: string) => {
    for (const node of list) {
      const path = prefix ? `${prefix} / ${node.name}` : node.name;
      items.push({
        id: node.id,
        label: node.name,
        depth,
        path,
        icon: <Folder size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />,
        count: counts?.[node.id] ?? node.count,
      });
      walk(node.children, depth + 1, path);
    }
  };
  walk(nodes, 0, "");
  return items;
}

/**
 * “移到文件夹”（`moving`，正看着某个文件夹时）与“加入文件夹”的去处（design/ui-system/components.md「选择浮层」）：限高、可查找的树形名单。
 * 只认选中的 ID，不拿同名末段猜位置；回车只落在键盘走到、或刚输入时就唯一匹配的那一行。
 */
export function SelectionFolderPicker({
  open = true,
  anchor,
  moving,
  aboveBar = false,
  folders,
  counts,
  onChoose,
  onClose,
}: {
  open?: boolean;
  anchor: HTMLElement | null;
  moving: boolean;
  /** 开在多选浮条上方；不给时开在指针处。 */
  aboveBar?: boolean;
  folders: FolderNode[];
  counts?: Record<string, number>;
  onChoose: (id: string, name: string) => void;
  onClose: (restore: boolean) => void;
}) {
  const { t } = useTranslation("inspector", { keyPrefix: "selection" });
  const items = folderItems(folders, counts);
  return (
    <PickerPopover
      open={open}
      destination
      anchor={anchor}
      side={aboveBar ? "top" : "bottom"}
      align={aboveBar ? "center" : "start"}
      // 多选浮条内边距 8 + 浮层常规间距 6。
      offset={aboveBar ? 14 : 0}
      label={t(moving ? "moveToFolder" : "addToFolder")}
      searchLabel={t("findFolder")}
      empty={t(folders.length ? "folderNotFound" : "noFolders")}
      items={items}
      value={null}
      onChoose={(id) => onChoose(id, items.find((item) => item.id === id)?.label ?? "")}
      onClose={onClose}
      className="selection-folder-picker"
    />
  );
}
