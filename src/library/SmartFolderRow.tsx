// 侧栏里智能文件夹的一行（docs/design/smart-folders.md 第 5 节）：从 smartFolderTree.tsx 分出来，数据与动作都在 SmartTree。
import type { KeyboardEvent, PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import { FolderSearch, FolderUp, FolderX, Pencil, PencilLine, SearchCheck } from "kubai-icons-react/line";
import type { SmartFolder } from "../bindings/SmartFolder";
import { FluidRow } from "../ui/FluidList";
import { MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import { Name } from "../ui/Name";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import type { MixedNode } from "./folderMove";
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
  onFold,
  onRename,
  onPointerDown,
  onMoveKey,
}: {
  tree: SmartTree;
  node: MixedNode;
  index: number;
  depth: number;
  parentId: string | null;
  parent: boolean;
  fold: boolean;
  current: boolean;
  onFold: () => void;
  onRename: () => void;
  onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
  onMoveKey: (e: KeyboardEvent<HTMLButtonElement>) => boolean;
}) {
  const { t } = useTranslation("library");
  const folder = tree.folder(node.id) as SmartFolder;
  const count = tree.count(node.id);
  const warnings = tree.warnings(node.id);
  const icon = <FolderSearch size={15} trigger="parent" strokeWidth={1.75} />;
  const editing = tree.isEditing(node.id);
  return (
    <FluidRow index={index}>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={
            <button
              type="button"
              data-folder-id={node.id}
              data-smart=""
              className="sidebar-item k-row smart-folder-row"
              data-depth={depth}
              data-parent-folder={parentId ?? undefined}
              data-editing={editing || undefined}
              // 改条件时墙看的是上级，选中仍标在这一行（“当前的一项”，不是页面）。
              aria-current={current ? (tree.held === undefined ? "page" : "true") : undefined}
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
            />
          }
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
          {editing && <EditingMark />}
          {warnings.length > 0 && (
            <Tip label={<span className="smart-folder-warnings">{warnings.join("\n")}</span>} side="right">
              <span className="lib-warn smart-folder-warn" aria-hidden="true">
                <WarnIcon />
              </span>
            </Tip>
          )}
          <span className="sidebar-count k-label">{count ?? ""}</span>
        </ContextMenu.Trigger>
        <MenuPopup label={t("folders.actions", { name: node.name })} width={200}>
          {tree.startNew && (
            <MenuItem
              icon={<FolderSearch size={14} trigger="parent" strokeWidth={1.75} />}
              onClick={() => tree.startNew?.({ parent: node.id })}
            >
              {t("smartFolders.new")}
            </MenuItem>
          )}
          <MenuItem
            icon={<SearchCheck size={14} trigger="parent" strokeWidth={1.75} />}
            onClick={() => tree.edit(folder)}
          >
            {t("smartFolders.editQuery")}
          </MenuItem>
          <MenuItem icon={<Pencil size={14} trigger="parent" strokeWidth={1.75} />} kbd="F2" onClick={onRename}>
            {t("folders.rename")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<FolderUp size={14} trigger="parent" strokeWidth={1.75} />}
            disabled={depth === 0}
            onClick={() => tree.moveToTop(node.id)}
          >
            {t("folders.moveToTop")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<FolderX size={14} trigger="parent" strokeWidth={1.75} />}
            danger
            onClick={() => tree.remove(node)}
          >
            {t("smartFolders.delete")}
          </MenuItem>
        </MenuPopup>
      </ContextMenu.Root>
    </FluidRow>
  );
}

/** 编辑中：名字后面一支小铅笔，和选中短条换成虚线一起表示“正在改它”（smart-folders.css）。 */
function EditingMark() {
  return (
    <span className="smart-folder-editing-mark" aria-hidden="true">
      <PencilLine size={12} trigger="none" strokeWidth={2} />
    </span>
  );
}

/**
 * 新建智能文件夹、还在查找框里写条件时，侧栏在落点占住的一行：和将来的新行同一层缩进，样子是编辑中的选中行。
 * 不是按钮，也不带 `data-folder-id`：拖动、挪动与落定动画都不认它。点“保存”后原地换成名字框。
 */
export function SmartFolderPlaceholder() {
  const { t } = useTranslation("library");
  return (
    <div className="sidebar-name k-row smart-folder-placeholder" data-editing="true" aria-current="true">
      <span className="k-row-icon" aria-hidden="true">
        <FolderSearch size={15} trigger="none" strokeWidth={1.75} />
      </span>
      <span className="sidebar-label k-label">{t("smartFolders.placeholder")}</span>
      <EditingMark />
    </div>
  );
}
