import type { DragEvent, KeyboardEvent, PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import {
  ArrowDown,
  ArrowUp,
  CornerDownRight,
  CornerUpLeft,
  Folder,
  FolderPlus,
  FolderSearch,
  FolderUp,
  FolderX,
  MoreHorizontal,
  Move,
  Pencil,
} from "kubai-icons-react/line";
import { FluidRow } from "../ui/FluidList";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuSubmenu } from "../ui/Menu";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import { Name } from "../ui/Name";
import { Tip } from "../ui/Tip";
import { FoldIcon } from "./FoldIcon";
import type { FolderMove, MixedNode } from "./folderMove";

export type FolderRowMoves = {
  up: FolderMove | null;
  down: FolderMove | null;
  into: FolderMove | null;
  out: FolderMove | null;
};

/**
 * 普通文件夹的一行（SidebarPane 的树里）：点一下进墙，双击或 F2 改名，拖动、Alt + 方向键或行菜单挪，图片墙上的图拖上来放进去。
 * 右键与行尾 ⋯ 菜单：新建子文件夹 · 新建智能文件夹 · 重命名 · 移动（上移 / 下移 / 移入上一个 / 移到上一层 / 移到顶层） · ─ · 删除文件夹。
 * 智能文件夹的挡板关着时没有“新建智能文件夹”。
 */
export function FolderRow({
  node,
  index,
  depth,
  parentId,
  parent,
  fold,
  current,
  count,
  drop,
  moves,
  onOpen,
  onRename,
  onFold,
  onMoveKey,
  onMove,
  onPointerDown,
  onDragOver,
  onDragLeave,
  onDrop,
  onNewSubfolder,
  onNewSmartFolder,
  onMoveToTop,
  onDelete,
}: {
  node: MixedNode;
  index: number;
  depth: number;
  parentId: string | null;
  parent: boolean;
  fold: boolean;
  current: "page" | undefined;
  count: number | null;
  /** 图片拖到这一行上，放下就进这个文件夹。 */
  drop: boolean;
  /** 由 `keyMove` 算出的四个移动目标；为 null 时菜单项禁用。 */
  moves: FolderRowMoves;
  onOpen: () => void;
  onRename: () => void;
  onFold: () => void;
  /** Alt + 方向键挪文件夹；是挪动的按键时返回 true。 */
  onMoveKey: (e: KeyboardEvent<HTMLButtonElement>) => boolean;
  onMove: (move: FolderMove) => void;
  onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
  onDragOver: (e: DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: DragEvent) => void;
  onNewSubfolder: () => void;
  /** 先打开这个文件夹，再开始在它里面新建智能文件夹（Item #176）。 */
  onNewSmartFolder?: () => void;
  onMoveToTop: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation("library");
  const menuItems = (
    <>
      <MenuItem icon={<FolderPlus size={14} trigger="parent" strokeWidth={1.75} />} onClick={onNewSubfolder}>
        {t("folders.newSubfolder")}
      </MenuItem>
      {onNewSmartFolder && (
        <MenuItem icon={<FolderSearch size={14} trigger="parent" strokeWidth={1.75} />} onClick={onNewSmartFolder}>
          {t("smartFolders.new")}
        </MenuItem>
      )}
      <MenuItem icon={<Pencil size={14} trigger="parent" strokeWidth={1.75} />} kbd="F2" onClick={onRename}>
        {t("folders.rename")}
      </MenuItem>
      <MenuSubmenu
        icon={<Move size={14} trigger="parent" strokeWidth={1.75} />}
        label={t("folders.move")}
        popupLabel={t("folders.move")}
        width={200}
      >
        <MenuItem
          icon={<ArrowUp size={14} trigger="parent" strokeWidth={1.75} />}
          kbd="Alt ↑"
          disabled={moves.up === null}
          onClick={() => moves.up && onMove(moves.up)}
        >
          {t("folders.moveUp")}
        </MenuItem>
        <MenuItem
          icon={<ArrowDown size={14} trigger="parent" strokeWidth={1.75} />}
          kbd="Alt ↓"
          disabled={moves.down === null}
          onClick={() => moves.down && onMove(moves.down)}
        >
          {t("folders.moveDown")}
        </MenuItem>
        <MenuItem
          icon={<CornerDownRight size={14} trigger="parent" strokeWidth={1.75} />}
          kbd="Alt →"
          disabled={moves.into === null}
          onClick={() => moves.into && onMove(moves.into)}
        >
          {t("folders.moveInto")}
        </MenuItem>
        <MenuItem
          icon={<CornerUpLeft size={14} trigger="parent" strokeWidth={1.75} />}
          kbd="Alt ←"
          disabled={moves.out === null}
          onClick={() => moves.out && onMove(moves.out)}
        >
          {t("folders.moveOut")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          icon={<FolderUp size={14} trigger="parent" strokeWidth={1.75} />}
          disabled={depth === 0}
          onClick={onMoveToTop}
        >
          {t("folders.moveToTop")}
        </MenuItem>
      </MenuSubmenu>
      <MenuSeparator />
      <MenuItem icon={<FolderX size={14} trigger="parent" strokeWidth={1.75} />} danger onClick={onDelete}>
        {t("folders.delete")}
      </MenuItem>
    </>
  );
  return (
    <FluidRow index={index}>
      <ContextMenu.Root>
        <ContextMenu.Trigger render={<div className="folder-row-wrap" />}>
          <button
            type="button"
            data-folder-id={node.id}
            className="sidebar-item k-row"
            data-depth={depth}
            data-parent-folder={parentId ?? undefined}
            data-drop={drop || undefined}
            aria-current={current}
            aria-label={count === null ? node.name : t("folders.folderCount", { name: node.name, count })}
            onClick={onOpen}
            onDoubleClick={onRename}
            onPointerDown={onPointerDown}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            onKeyDown={(e) => {
              if (onMoveKey(e)) return;
              if (parent && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
                // ← 折起、→ 展开；已经是那个样子时不吃掉按键。
                if ((e.key === "ArrowLeft") !== fold) {
                  e.preventDefault();
                  onFold();
                }
              } else if (e.key === "F2") {
                e.preventDefault();
                onRename();
              } else if (isMenuKey(e)) {
                e.preventDefault();
                openMenuAt(e.currentTarget);
              }
            }}
            data-kubai-trigger
          >
            {parent ? (
              // 点图标折起或展开，不选中这一行；连点两下也不进入改名。悬停写明点它做什么。
              <Tip label={fold ? t("folders.unfold") : t("folders.fold")} side="right" focus={false}>
                <span
                  className="k-row-icon k-fold"
                  aria-hidden="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    onFold();
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                  }}
                >
                  <FoldIcon />
                </span>
              </Tip>
            ) : (
              <span className="k-row-icon" aria-hidden="true">
                <Folder size={15} trigger="parent" strokeWidth={1.75} />
              </span>
            )}
            <Name className="sidebar-label k-label">{node.name}</Name>
            <span className="sidebar-count k-label">{count}</span>
          </button>
          <Menu.Root modal={false}>
            <Tip label={t("folders.actionsTitle")}>
              <Menu.Trigger
                className="k-icon-btn folder-more"
                aria-label={t("folders.actions", { name: node.name })}
                data-kubai-trigger
              >
                <MoreHorizontal size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              </Menu.Trigger>
            </Tip>
            <MenuPopup label={t("folders.actions", { name: node.name })} width={200}>
              {menuItems}
            </MenuPopup>
          </Menu.Root>
        </ContextMenu.Trigger>
        <MenuPopup label={t("folders.actions", { name: node.name })} width={200}>
          {menuItems}
        </MenuPopup>
      </ContextMenu.Root>
    </FluidRow>
  );
}
