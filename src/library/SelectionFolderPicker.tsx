import { Folder } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { FolderNode } from "../bindings/FolderNode";
import type { WorkspaceDirectory } from "../bindings/WorkspaceDirectory";
import { workspaceStatusKey, workspaceStatusMirror } from "../state/library";
import { PickerPopover, type PickerItem } from "../ui/PickerPopover";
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

function* pathsNamed(nodes: FolderNode[], name: string, parent: string[] = []): Generator<string[]> {
  for (const node of nodes) {
    const path = [...parent, node.name];
    if (node.name === name) yield path;
    if (node.children.length) yield* pathsNamed(node.children, name, path);
  }
}

// 窄窗叠放两条提示时，保留区分去处的那一级，只缩短后面相同的长名字。
function compactPath(parts: string[], items: PickerItem[]) {
  if (parts.length < 2 || parts.join(" / ").length <= 40) return parts;
  const segmenter = new Intl.Segmenter();
  const shorten = (name: string) => {
    const chars = Array.from(segmenter.segment(name), ({ segment }) => segment);
    if (chars.length <= 9) return name;
    const head = chars.slice(0, 4).join("");
    const tail = chars.slice(-4).join("");
    const similar = items.filter(({ label }) => label !== name && label.startsWith(head) && label.endsWith(tail));
    if (!similar.length) return `${head}…${tail}`;
    // 首尾相同时，保留别的名字里没有的一段。找不到这样的片段就用原名。
    const middle = chars.slice(4, -4);
    for (let i = 0; i < middle.length; i += 4) {
      const part = middle.slice(i, i + 4).join("");
      if (similar.every(({ label }) => !label.includes(part))) {
        return `${head}${i ? "…" : ""}${part}${i + 4 < middle.length ? "…" : ""}${tail}`;
      }
    }
    return name;
  };
  if (parts.length > 3) return [parts[0], "…", shorten(parts[parts.length - 1])];
  return [parts[0], ...parts.slice(1).map(shorten)];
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
  safe,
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
  safe: boolean;
  providers?: WorkspaceDirectory[];
  onChoose: (id: string, name: string) => void;
  onClose: (restore: boolean) => void;
}) {
  const { t } = useTranslation("inspector", { keyPrefix: "selection" });
  const current = providers.find((p) => p.registration.library.id === libraryId);
  const items = folderItems(folders, current?.descendants);

  // 在点选时按 ID 记下去处。只用这次名单和已有目录，写完后换库或改名不影响这条提示。
  function choose(id: string) {
    const path = folderPath(folders, id);
    if (!path) return;
    const leaf = path[path.length - 1];
    // 目录还没读到时，主窗口可能已有同一安全模式下的图库名。只看快照，不发起读取。
    const known = current ? undefined : workspaceStatusMirror.snapshot(workspaceStatusKey(safe)).value?.libraries;
    const library =
      current?.registration.library.name ?? known?.find(({ library }) => library.id === libraryId)?.library.name;
    let matches = [...pathsNamed(folders, leaf)];
    let showLibrary = (known?.length ?? 0) > 1;
    // 跨库只用图库名。同名图库还要一起比较上级文件夹，不能带出磁盘位置。
    for (const { registration, sidebar } of providers) {
      if (registration.library.id === libraryId || !sidebar) continue;
      for (const other of pathsNamed(sidebar.folders, leaf)) {
        showLibrary = true;
        if (registration.library.name !== library) break;
        matches.push(other);
      }
    }
    // 从末级向上比。另一条已到顶时，下一层是图库名，可能恰好和这边的上级同名。
    let depth = 1;
    while (depth < path.length && matches.length > 1) {
      const parent = path.at(-depth - 1);
      matches = matches.filter((other) => (other.length === depth ? library : other.at(-depth - 1)) === parent);
      depth++;
    }
    if (matches.some((other) => other.length !== path.length)) showLibrary = true;
    const parts = compactPath(path.slice(-depth), items);
    const folderName = parts.join(" / ");
    if (showLibrary && library) parts.unshift(library);
    const name = parts.join(" / ");
    // “ / ”也可以是单个文件夹名的一部分。撞名时只换层级之间的分隔符。
    const clash = items.some(({ label }) => label === name || (depth > 1 && label === folderName));
    onChoose(id, clash ? parts.join(" › ") : name);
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
