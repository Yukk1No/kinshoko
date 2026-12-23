// 侧栏里智能文件夹的一行（docs/design/smart-folders.md 第 5 节）：从 smartFolderTree.tsx 分出来，数据与动作都在 SmartTree。
import type { KeyboardEvent, PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import {
  ArrowDown,
  ArrowUp,
  CornerDownRight,
  CornerUpLeft,
  FolderSearch,
  FolderUp,
  FolderX,
  MoreHorizontal,
  Move,
  Pencil,
  SearchCheck,
} from "kubai-icons-react/line";
import type { SmartFolder } from "../bindings/SmartFolder";
import { FluidRow } from "../ui/FluidList";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuSubmenu } from "../ui/Menu";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import { Name } from "../ui/Name";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import type { FolderMove, MixedNode } from "./folderMove";
import type { FolderRowMoves } from "./FolderRow";
import type { SmartTree } from "./smartFolderTree";
import { SmartFolderQuery } from "./SmartFolderQuery";

/** 智能文件夹的一行：样子与文件夹行相同，图标是 FolderSearch，张数算好再填；不接收拖来的图片。名字上悬停列出它的条件。 */
export function SmartFolderRow({
  tree,
  node,
  index,
  depth,
  parentId,
  parent,
  fold,
  current,
  moves,
  onFold,
  onRename,
  onPointerDown,
  onMoveKey,
  onMove,
}: {
  tree: SmartTree;
  node: MixedNode;
  index: number;
  depth: number;
  parentId: string | null;
  parent: boolean;
  fold: boolean;
  current: boolean;
  /** 由 `smartKeyMove` 算出的四个移动目标；为 null 时菜单项禁用。 */
  moves: FolderRowMoves;
  onFold: () => void;
  onRename: () => void;
  onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
  onMoveKey: (e: KeyboardEvent<HTMLButtonElement>) => boolean;
  onMove: (move: FolderMove) => void;
}) {
  const { t } = useTranslation("library");
  const folder = tree.folder(node.id) as SmartFolder;
  const count = tree.count(node.id);
  const warnings = tree.warnings(node.id);
  const icon = <FolderSearch size={15} trigger="parent" strokeWidth={1.75} />;
  const menuItems = (
    <>
      {tree.startNew && (
        <MenuItem
          icon={<FolderSearch size={14} trigger="parent" strokeWidth={1.75} />}
          onClick={() => tree.startNew?.({ parent: node.id })}
        >
          {t("smartFolders.new")}
        </MenuItem>
      )}
      <MenuItem icon={<SearchCheck size={14} trigger="parent" strokeWidth={1.75} />} onClick={() => tree.edit(folder)}>
        {t("smartFolders.editQuery")}
      </MenuItem>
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
          onClick={() => tree.moveToTop(node.id)}
        >
          {t("folders.moveToTop")}
        </MenuItem>
      </MenuSubmenu>
      <MenuSeparator />
      <MenuItem
        icon={<FolderX size={14} trigger="parent" strokeWidth={1.75} />}
        danger
        onClick={() => tree.remove(node)}
      >
        {t("smartFolders.delete")}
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
            data-smart=""
            className="sidebar-item k-row smart-folder-row"
            data-depth={depth}
            data-parent-folder={parentId ?? undefined}
            aria-current={current ? "page" : undefined}
            aria-label={count === undefined ? node.name : t("folders.folderCount", { name: node.name, count })}
            aria-description={warnings.length > 0 ? warnings.join("\n") : undefined}
            onClick={() => tree.open(node.id)}
            onDoubleClick={onRename}
            onPointerDown={onPointerDown}
            // 图片放不进智能文件夹：不接住，指针显示放不了；这一行不高亮，只变淡，离开或松手后复原。
            onDragOver={(e) => {
              if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
              e.currentTarget.dataset.refuse = "";
            }}
            onDragLeave={(e) => delete e.currentTarget.dataset.refuse}
            onDrop={(e) => delete e.currentTarget.dataset.refuse}
            onBlur={(e) => delete e.currentTarget.dataset.quietFocus}
            onKeyDown={(e) => {
              delete e.currentTarget.dataset.quietFocus;
              if (onMoveKey(e)) return;
              if (parent && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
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
              <Tip label={fold ? t("folders.unfold") : t("folders.fold")} side="right" focus={false}>
                <span
                  className="k-row-icon k-fold smart-folder-fold"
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
                  {icon}
                </span>
              </Tip>
            ) : (
              <span className="k-row-icon" aria-hidden="true">
                {icon}
              </span>
            )}
            <Name
              className="sidebar-label k-label"
              side="right"
              more={<SmartFolderQuery query={folder.query} libraryId={tree.libraryId} safe={tree.safe} />}
            >
              {node.name}
            </Name>
            {warnings.length > 0 && (
              <Tip label={<span className="smart-folder-warnings">{warnings.join("\n")}</span>} side="right">
                <span className="lib-warn smart-folder-warn" aria-hidden="true">
                  <WarnIcon />
                </span>
              </Tip>
            )}
            <span className="sidebar-count k-label">{count ?? ""}</span>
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
