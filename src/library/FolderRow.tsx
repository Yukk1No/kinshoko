import type { CSSProperties, DragEvent, KeyboardEvent, PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import { Folder, FolderPlus, FolderSearch, FolderUp, FolderX, Pencil } from "kubai-icons-react/line";
import { formatNumber } from "../i18n/format";
import { FluidRow } from "../ui/FluidList";
import { MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import { Name } from "../ui/Name";
import { Tip } from "../ui/Tip";
import { SPRING_OPEN_MS } from "./fileDrag";
import { FoldIcon } from "./FoldIcon";
import type { MixedNode } from "./folderMove";

/** 填满底色与展开同时到（sidebar.css 的 sidebar-opening）。 */
const OPENING = { "--spring-open": `${SPRING_OPEN_MS}ms` } as CSSProperties;

/**
 * 普通文件夹的一行（SidebarPane 的树里）：点一下进墙，双击或 F2 改名，拖动或 Alt + 方向键挪，图片墙上的图拖上来放进去。
 * 右键菜单（#102 表“侧栏 · 文件夹”，#114）：新建子文件夹 · 新建智能文件夹 · 重命名 · ─ · 移到顶层 · ─ · 删除文件夹。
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
  files,
  onOpen,
  onRename,
  onFold,
  onMoveKey,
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
  /** 从窗口外拖着的文件松手就进这个文件夹：件数（可能读不到），以及是不是正等着展开它。 */
  files: { count?: number; opening: boolean } | null;
  onOpen: () => void;
  onRename: () => void;
  onFold: () => void;
  /** Alt + 方向键挪文件夹；是挪动的按键时返回 true。 */
  onMoveKey: (e: KeyboardEvent<HTMLButtonElement>) => boolean;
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
  return (
    <FluidRow index={index}>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={
            <button
              type="button"
              data-folder-id={node.id}
              className="sidebar-item k-row"
              data-depth={depth}
              data-parent-folder={parentId ?? undefined}
              data-drop={drop || (files ? "files" : undefined)}
              data-opening={files?.opening || undefined}
              style={files?.opening ? OPENING : undefined}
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
            />
          }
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
          {files?.count !== undefined && (
            <span className="sidebar-incoming k-label">+{formatNumber(files.count)}</span>
          )}
          <span className="sidebar-count k-label">{count}</span>
        </ContextMenu.Trigger>
        <MenuPopup label={t("folders.actions", { name: node.name })} width={200}>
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
          <MenuItem
            icon={<FolderUp size={14} trigger="parent" strokeWidth={1.75} />}
            disabled={depth === 0}
            reason={depth === 0 ? t("folders.alreadyTop") : undefined}
            onClick={onMoveToTop}
          >
            {t("folders.moveToTop")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<FolderX size={14} trigger="parent" strokeWidth={1.75} />} danger onClick={onDelete}>
            {t("folders.delete")}
          </MenuItem>
        </MenuPopup>
      </ContextMenu.Root>
    </FluidRow>
  );
}
