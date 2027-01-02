import { EmptyState } from "../ui/EmptyState";
import { useWorkspaceDirectories } from "../library/workspaceDirectoriesMirror";
import { mixedTree } from "../library/smartFolderTree";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { smartFoldersMirror, SMART_FOLDERS_VISIBLE } from "../state/smartFolders";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { FileImage, FolderOpen, FolderX } from "kubai-icons-react/line";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { ImportControl } from "../library/ImportMenu";
import { useSmartFolderScope } from "../library/useSmartFolderScope";
import type { SmartFolderTopbar } from "./useSmartFolders";

/**
 * 图片墙空状态那句话后面的下一步：查找没有结果时清除条件；空图库直接给导入入口，
 * 不让新手先去找右上角的导入按钮。其他范围（文件夹、未归类、回收站、智能文件夹）只有那句话。
 */
export function WallEmptyAction({
  searching,
  scope,
  smartFolder,
  importControl,
  onClearConditions,
}: {
  searching: boolean;
  scope: BrowseScope;
  /** 在智能文件夹里：浏览范围是图库的全部，但空着不是图库空着。 */
  smartFolder: boolean;
  importControl: RefObject<ImportControl | null>;
  onClearConditions: () => void;
}) {
  const { t } = useTranslation("workspace");
  if (searching) {
    return (
      <button type="button" className="k-btn" onClick={onClearConditions}>
        <span className="k-label">{t("empty.clearConditions")}</span>
      </button>
    );
  }
  if (scope.kind !== "all" || smartFolder) return null;
  return (
    <>
      <button
        type="button"
        className="k-btn is-primary"
        data-guide="import-empty"
        onClick={() => importControl.current?.files()}
        data-kubai-trigger
      >
        <FileImage size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        <span className="k-label">{t("empty.importFiles")}</span>
      </button>
      <button type="button" className="k-btn" onClick={() => importControl.current?.folder()} data-kubai-trigger>
        <FolderOpen size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        <span className="k-label">{t("empty.importFolder")}</span>
      </button>
    </>
  );
}

/** 智能文件夹的收图范围用不了，所以一张也没有：写明原因，重选范围或一步改用整个图库。 */
export function LostScopeEmpty({
  current: { folder, libraryId, safe, edit, widen },
}: {
  current: NonNullable<SmartFolderTopbar["current"]>;
}) {
  const { t } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  const { target } = useSmartFolderScope(folder, libraryId, safe);
  return (
    <EmptyState
      size="page"
      icon={<FolderX size={24} strokeWidth={1.75} trigger="none" />}
      title={target ? t("unavailable") : t("gone")}
      actions={
        <>
          <button type="button" className="k-btn is-primary" onClick={edit}>
            <span className="k-label">{t("changeScope")}</span>
          </button>
          <button type="button" className="k-btn" onClick={widen}>
            <span className="k-label">{t("useWhole")}</span>
          </button>
        </>
      }
    />
  );
}

export function useContainerEmpty(scope: WorkspaceScope, safe: boolean, enabled: boolean) {
  const { t } = useTranslation("workspace");
  const id =
    scope.kind === "library" && (scope.scope.kind === "folderTree" || scope.scope.kind === "folder")
      ? scope.scope.id
      : null;
  const libraryId = scope.kind === "library" ? scope.libraryId : "";
  const dirs = useWorkspaceDirectories(safe, enabled && !!id && SMART_FOLDERS_VISIBLE);
  const provider = dirs.value?.providers.find((p) => p.registration.library.id === libraryId);
  const empty = !!id && !dirs.error && provider?.descendants[id] === 0;
  const rows = useBackendMirror(smartFoldersMirror, libraryId, empty);
  if (
    !empty ||
    !provider?.sidebar ||
    !rows.value ||
    rows.error ||
    !mixedTree(provider.sidebar.folders, rows.value).containers.has(id)
  )
    return null;
  return (
    <EmptyState
      size="page"
      icon={<FolderOpen size={24} strokeWidth={1.75} trigger="none" />}
      title={t("empty.container")}
      hint={t("empty.expandSmart")}
    />
  );
}
