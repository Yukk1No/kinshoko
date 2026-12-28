import { Folder } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { FolderNode } from "../bindings/FolderNode";
import type { WorkspaceDirectory } from "../bindings/WorkspaceDirectory";
import { PickerPopover, type PickerItem } from "../ui/PickerPopover";
import { libraryDisplayNames } from "./library-path";
import { folderPath } from "./WorkspacePaneRows";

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

function hasFolderNamed(nodes: FolderNode[], name: string): boolean {
  return nodes.some((node) => node.name === name || hasFolderNamed(node.children, name));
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
  libraryId,
  providers = [],
  onChoose,
  onClose,
}: {
  open?: boolean;
  anchor: HTMLElement | null;
  moving: boolean;
  /** 开在多选浮条上方；不给时开在指针处。 */
  aboveBar?: boolean;
  folders: FolderNode[];
  libraryId: string;
  providers?: WorkspaceDirectory[];
  onChoose: (id: string, name: string) => void;
  onClose: (restore: boolean) => void;
}) {
  const { t } = useTranslation("inspector", { keyPrefix: "selection" });
  const counts = providers.find((p) => p.registration.library.id === libraryId)?.descendants;
  const items = folderItems(folders, counts);

  // 在点选时按 ID 记下去处。只用这次名单和已有目录，写完后换库或改名不影响这条提示。
  function choose(id: string) {
    const path = folderPath(folders, id);
    if (!path) return;
    const leaf = path[path.length - 1];
    let matches = items.filter((item) => item.label === leaf);
    // 从末级往上补到足以区分为止，避免长路径挤掉真正不同的那一段。
    let name = leaf;
    for (let i = path.length - 2; i >= 0 && matches.length > 1; i--) {
      name = `${path[i]} / ${name}`;
      matches = matches.filter((item) => item.path === name || item.path?.endsWith(` / ${name}`));
    }
    // 到顶仍与更深的路径重名，或别的图库也有同名项，才写明图库。整条路径相同时保留原名。
    const needsLibrary =
      (matches.length > 1 && matches.some((item) => item.path !== name)) ||
      providers.some(
        (p) => p.registration.library.id !== libraryId && p.sidebar && hasFolderNamed(p.sidebar.folders, leaf),
      );
    const library = needsLibrary && libraryDisplayNames(providers.map((p) => p.registration.library)).get(libraryId);
    onChoose(id, library ? `${library} / ${name}` : name);
  }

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
      onChoose={choose}
      onClose={onClose}
      className="selection-folder-picker"
    />
  );
}
