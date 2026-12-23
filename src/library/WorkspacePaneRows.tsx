import type { ReactNode } from "react";
import {
  Export,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  FolderUp,
  ListX,
  Pencil,
  RotateCw,
  Trash,
} from "kubai-icons-react/line";
import { ContextMenu } from "@base-ui/react/context-menu";
import { useTranslation } from "react-i18next";
import { FluidList, FluidRow } from "../ui/FluidList";
import { MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import type { WorkspaceDirectory } from "../bindings/WorkspaceDirectory";
import type { FolderNode } from "../bindings/FolderNode";
import { describeCommandError } from "../ipc/commandError";
import { Tip } from "../ui/Tip";

export function folderPath(nodes: FolderNode[], id: string, parent: string[] = []): string[] | null {
  for (const node of nodes) {
    const path = [...parent, node.name];
    if (node.id === id) return path;
    const found = folderPath(node.children, id, path);
    if (found) return found;
  }
  return null;
}

/**
 * 图库标题的操作（#102 表“侧栏 · 图库标题”，#114）：`⋯` 与右键菜单是同一组菜单项。
 * 新建文件夹 · 新建智能文件夹 · 重命名 · 在资源管理器中打开 · 导出 · 移动 · 升级（旧版图库） · 重新连接（未连接时） ·
 * ─ · 从列表移除。要读图库里的内容才能做的几项，图库不可用时停用，悬停说明原因。
 */
export function LibraryMenuItems({
  provider,
  onNewFolder,
  onNewSmartFolder,
  onRename,
  onReveal,
  onExport,
  onRecheck,
  onUpgrade,
  onMove,
  onRemove,
}: {
  provider: WorkspaceDirectory;
  onNewFolder: () => void;
  /** 只在智能文件夹的挡板打开时给出（docs/design/smart-folders.md 第 9 节）。 */
  onNewSmartFolder?: () => void;
  onRename: () => void;
  onReveal: () => void;
  onExport: () => void;
  onRecheck?: () => void;
  onUpgrade?: () => void;
  onMove?: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "libraryMenu" });
  const { unavailable } = provider.registration;
  const needsLibrary = {
    disabled: !provider.sidebar || Boolean(unavailable),
    reason: unavailable ? describeCommandError(unavailable) : undefined,
  };
  return (
    <>
      <MenuItem
        icon={<FolderPlus size={14} trigger="parent" strokeWidth={1.75} />}
        {...needsLibrary}
        onClick={onNewFolder}
      >
        {t("newFolder")}
      </MenuItem>
      {onNewSmartFolder && (
        <MenuItem
          icon={<FolderSearch size={14} trigger="parent" strokeWidth={1.75} />}
          {...needsLibrary}
          onClick={onNewSmartFolder}
        >
          {t("newSmartFolder")}
        </MenuItem>
      )}
      <MenuItem
        icon={<Pencil size={14} trigger="parent" strokeWidth={1.75} />}
        kbd="F2"
        {...needsLibrary}
        onClick={onRename}
      >
        {t("rename")}
      </MenuItem>
      <MenuItem icon={<FolderOpen size={14} trigger="parent" strokeWidth={1.75} />} onClick={onReveal}>
        {t("reveal")}
      </MenuItem>
      <MenuItem icon={<Export size={14} trigger="parent" strokeWidth={1.75} />} {...needsLibrary} onClick={onExport}>
        {t("export")}
      </MenuItem>
      {onMove && (
        <MenuItem icon={<FolderInput size={14} trigger="parent" strokeWidth={1.75} />} onClick={onMove}>
          {t("move")}
        </MenuItem>
      )}
      {onUpgrade && (
        <MenuItem icon={<FolderUp size={14} trigger="parent" strokeWidth={1.75} />} onClick={onUpgrade}>
          {t("upgrade")}
        </MenuItem>
      )}
      {unavailable && onRecheck && (
        <MenuItem icon={<RotateCw size={14} trigger="parent" strokeWidth={1.75} />} onClick={onRecheck}>
          {t("reconnect")}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem icon={<ListX size={14} trigger="parent" strokeWidth={1.75} />} onClick={onRemove}>
        {t("remove")}
      </MenuItem>
    </>
  );
}

/**
 * 回收站行：始终显示各图库合计（ADR-0008）。
 * 右键菜单（#102 表“侧栏 · 回收站”，#114）：清空回收站，危险项，先确认。
 */
export function TrashRow({
  count,
  current,
  disabled,
  onClick,
  menu,
}: {
  count: number | undefined;
  current?: boolean;
  disabled?: boolean;
  onClick: () => void;
  menu: ReactNode;
}) {
  const { t } = useTranslation("library", { keyPrefix: "trash" });
  return (
    <FluidList>
      <FluidRow index={0}>
        <ContextMenu.Root>
          <Tip label={disabled && count !== undefined ? t("noneConnected") : t("title")} align="start">
            <ContextMenu.Trigger
              render={
                <button
                  type="button"
                  className="sidebar-item k-row"
                  aria-current={current ? "page" : undefined}
                  disabled={disabled}
                  aria-label={count === undefined ? t("labelLoading") : t("label", { count })}
                  onClick={onClick}
                  data-kubai-trigger
                />
              }
            >
              <span className="k-row-icon" aria-hidden="true">
                <Trash size={15} trigger="parent" strokeWidth={1.75} />
              </span>
              <span className="sidebar-label k-label">{t("title")}</span>
              <span className="sidebar-count k-label">{count ?? ""}</span>
            </ContextMenu.Trigger>
          </Tip>
          <MenuPopup label={t("actions")} width={220}>
            {menu}
          </MenuPopup>
        </ContextMenu.Root>
      </FluidRow>
    </FluidList>
  );
}
