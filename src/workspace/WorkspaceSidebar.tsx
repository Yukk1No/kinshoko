import { PanelLeftClose } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { memo, type ComponentProps, type ReactNode } from "react";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { CaptureHistoryPanel } from "../desktop/CaptureHistoryPanel";
import { ReferenceGroups } from "../desktop/DeskGroupsPanel";
import { WorkspacePane } from "../library/WorkspacePane";
import { SmartFolderContext, type SmartFolderActions } from "./useSmartFolders";
import type { Section } from "../shell/Rail";
import { SideSheet } from "../shell/WindowSheets";
import { Tip } from "../ui/Tip";

/** 工作区左栏：文件夹（图库与查找范围）、参考组或截图历史。 */
export const WorkspaceSidebar = memo(function WorkspaceSidebar({
  section,
  onPaneOpen,
  libraryControls,
  status,
  workspaceScope,
  safe,
  reloadKey,
  onError,
  onMessage,
  recheck,
  onLibraryRemoved,
  onLibraryRestore,
  onScope,
  capture,
  smartFolders = null,
}: {
  section: Section;
  onPaneOpen: (open: boolean) => void;
  libraryControls: ReactNode;
  status: WorkspaceStatus | null;
  workspaceScope: WorkspaceScope;
  safe: boolean;
  reloadKey: number;
  onError: (error: unknown) => void;
  onMessage?: (message: string) => void;
  recheck: () => void;
  onLibraryRemoved?: (libraryId: string) => void;
  onLibraryRestore?: (root: string) => Promise<void>;
  onScope: (next: WorkspaceScope) => void;
  capture?: ComponentProps<typeof CaptureHistoryPanel>;
  /** 智能文件夹的新建与编辑（挡板关着时为 null）。 */
  smartFolders?: SmartFolderActions | null;
}) {
  const { t } = useTranslation("workspace");
  const collapse = (
    <Tip label={t("collapsePane")} keys="Ctrl+B">
      <button
        type="button"
        className="k-icon-btn"
        aria-label={t("collapsePane")}
        onClick={() => onPaneOpen(false)}
        data-kubai-trigger
      >
        <PanelLeftClose size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
      </button>
    </Tip>
  );
  return (
    <SideSheet
      aria-label={
        section === "browse" ? t("pane.folders") : section === "groups" ? t("pane.groups") : t("pane.capturesLabel")
      }
    >
      {/* 参考组侧栏的标题就是组名，标题行由它自己画。 */}
      {section !== "groups" && (
        <header className="pane-head" data-tauri-drag-region>
          {section === "browse" ? (
            // 收起时图库控件留着，随侧栏一起被盖住（收起的侧栏不可操作，顶栏也不另放一套）。
            <div className="pane-library">{libraryControls}</div>
          ) : (
            <h1 className="k-title">{t("pane.captures")}</h1>
          )}
          {collapse}
        </header>
      )}
      <div className="pane-body" hidden={section !== "browse"}>
        <SmartFolderContext value={smartFolders}>
          <WorkspacePane
            status={status}
            scope={workspaceScope}
            safeMode={safe}
            reloadKey={reloadKey}
            onError={onError}
            onMessage={onMessage}
            onRecheck={recheck}
            onRemoved={onLibraryRemoved}
            onRestore={onLibraryRestore}
            onScope={onScope}
          ></WorkspacePane>
        </SmartFolderContext>
      </div>
      {section === "groups" && <ReferenceGroups collapse={collapse} />}
      {section === "captures" && <CaptureHistoryPanel {...capture} />}
    </SideSheet>
  );
});
