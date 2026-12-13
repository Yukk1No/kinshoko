import { PanelLeftClose } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { ComponentProps, ReactNode } from "react";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { CaptureHistoryPanel } from "../desktop/CaptureHistoryPanel";
import { DeskNewGroupButton, ReferenceGroups } from "../desktop/DeskGroupsPanel";
import { WorkspacePane } from "../library/WorkspacePane";
import { SmartFolderContext, type SmartFolderActions } from "./useSmartFolders";
import { useFloatEscape } from "../shell/paneFit";
import type { Section } from "../shell/Rail";
import { SideSheet } from "../shell/WindowSheets";
import { Tip } from "../ui/Tip";

/** 工作区左栏：文件夹（图库与查找范围）、参考组或截图历史。 */
export function WorkspaceSidebar({
  section,
  paneOpen,
  floating,
  paneRef,
  onPaneToggle,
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
  paneOpen: boolean;
  /** 窄窗口里侧栏浮在图片墙上（paneFit）；Esc 收回。 */
  floating?: boolean;
  /** 侧栏元素，主窗口据此看它的宽度过渡，过渡中图片墙不逐帧重排。 */
  paneRef?: (element: HTMLElement | null) => void;
  onPaneToggle: () => void;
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
  useFloatEscape(!!floating, onPaneToggle);
  const libInPane = paneOpen && section === "browse";
  const { t } = useTranslation("workspace");
  const sectionName = section === "groups" ? t("pane.groups") : t("pane.captures");
  return (
    <SideSheet
      ref={paneRef}
      collapse={{ open: paneOpen, floating }}
      aria-label={
        section === "browse" ? t("pane.folders") : section === "groups" ? t("pane.groups") : t("pane.capturesLabel")
      }
    >
      <header className="pane-head" data-tauri-drag-region>
        {section === "browse" ? (
          <div className="pane-library">{libInPane && libraryControls}</div>
        ) : (
          <h1 className="k-title">{sectionName}</h1>
        )}
        {section === "groups" && <DeskNewGroupButton />}
        <Tip label={t("collapsePane")} keys="Ctrl+B">
          <button
            type="button"
            className="k-icon-btn"
            aria-label={t("collapsePane")}
            onClick={onPaneToggle}
            data-kubai-trigger
          >
            <PanelLeftClose size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
      </header>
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
      {section === "groups" && <ReferenceGroups />}
      {section === "captures" && <CaptureHistoryPanel {...capture} />}
    </SideSheet>
  );
}
