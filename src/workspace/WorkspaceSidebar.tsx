import { PanelLeftClose } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { ComponentProps, ReactNode } from "react";
import { CaptureHistoryPanel } from "../desktop/CaptureHistoryPanel";
import { ReferenceGroups } from "../desktop/DeskGroupsPanel";
import { WorkspacePane } from "../library/WorkspacePane";
import { SmartFolderContext, type SmartFolderActions } from "./useSmartFolders";
import type { Section } from "../shell/Rail";
import { SideSheet } from "../shell/WindowSheets";
import { Tip } from "../ui/Tip";

type PaneProps = ComponentProps<typeof WorkspacePane>;

/** 工作区左栏：文件夹（图库与查找范围）、参考组或截图历史。 */
export function WorkspaceSidebar({
  section,
  onPaneOpen,
  libraryControls,
  workspaceScope,
  safe,
  recheck,
  onLibraryRemoved,
  onLibraryRestore,
  capture,
  smartFolders = null,
  ...pane
}: Pick<PaneProps, "status" | "reloadKey" | "onError" | "onMessage" | "onScope"> & {
  section: Section;
  onPaneOpen: (open: boolean) => void;
  libraryControls: ReactNode;
  workspaceScope: PaneProps["scope"];
  safe: boolean;
  recheck: () => void;
  onLibraryRemoved?: PaneProps["onRemoved"];
  onLibraryRestore?: PaneProps["onRestore"];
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
        <header className="pane-head" data-tauri-drag-region="deep">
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
            {...pane}
            scope={workspaceScope}
            safeMode={safe}
            onRecheck={recheck}
            onRemoved={onLibraryRemoved}
            onRestore={onLibraryRestore}
          />
        </SmartFolderContext>
      </div>
      {section === "groups" && <ReferenceGroups collapse={collapse} />}
      {section === "captures" && <CaptureHistoryPanel {...capture} />}
    </SideSheet>
  );
}
