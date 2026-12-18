import { LayoutPanelLeft, PanelLeftClose, PanelLeftOpen } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { useRef, type ComponentProps, type ReactNode } from "react";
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
import { useHandleSpring } from "./useHandleSpring";

/**
 * 工作区左栏：文件夹（图库与查找范围）、参考组或截图历史。
 * 固定时并排在墙边；没固定或窗口太窄时收成左边的把手，点把手从上面抽出、盖在图片墙上（paneFit.ts `usePaneFold`）。
 */
export function WorkspaceSidebar({
  section,
  paneOpen,
  docked = paneOpen,
  floating,
  onPin,
  paneRef,
  onPaneToggle,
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
  paneOpen: boolean;
  /** 并排在墙边。不并排时左边留着把手，侧栏是抽屉。 */
  docked?: boolean;
  /** 抽屉开着，盖在图片墙上（paneFit）；Esc、点外面收回。 */
  floating?: boolean;
  /** 把开着的抽屉固定成并排；窗口太窄、并排放不下时没有。 */
  onPin?: () => void;
  /** 侧栏元素，主窗口据此量详情面板开合时墙的终点宽度。 */
  paneRef?: (element: HTMLElement | null) => void;
  onPaneToggle: () => void;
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
  useFloatEscape(!!floating, onPaneToggle);
  const { t } = useTranslation("workspace");
  const sectionName = section === "groups" ? t("pane.groups") : t("pane.captures");
  const collapseButton = useRef<HTMLButtonElement>(null);
  const spring = useHandleSpring(paneOpen, onPaneOpen);
  return (
    <>
      {/* 抽屉开着时墙上蒙一层淡遮罩，点它收回；收着时透明、不接指针，跟着抽屉淡入淡出。 */}
      {!docked && (
        <div className="pane-scrim" data-open={floating || undefined} aria-hidden="true" onClick={onPaneToggle} />
      )}
      {!docked && (
        <Tip label={t("expandPane")} keys="Ctrl+B" side="right">
          <button
            type="button"
            className="sidebar-handle"
            aria-label={t("expandPane")}
            aria-expanded={paneOpen}
            onClick={onPaneToggle}
            {...spring}
            data-kubai-trigger
          >
            <PanelLeftOpen size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
      )}
      <SideSheet
        ref={paneRef}
        collapse={{ open: paneOpen, docked }}
        aria-label={
          section === "browse" ? t("pane.folders") : section === "groups" ? t("pane.groups") : t("pane.capturesLabel")
        }
      >
        <header className="pane-head" data-tauri-drag-region>
          {section === "browse" ? (
            // 收起时图库控件留着，随纸一起滑走（收起的侧栏不可操作，顶栏也不另放一套）。
            <div className="pane-library">{libraryControls}</div>
          ) : (
            <h1 className="k-title">{sectionName}</h1>
          )}
          {section === "groups" && <DeskNewGroupButton />}
          {floating && onPin && (
            <Tip label={t("pinPane")}>
              <button
                type="button"
                className="k-icon-btn pane-pin"
                aria-label={t("pinPane")}
                onClick={() => {
                  onPin();
                  // 固定后这颗按钮不在了，焦点留在同一处的收起按钮上。
                  collapseButton.current?.focus();
                }}
                data-kubai-trigger
              >
                <LayoutPanelLeft size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              </button>
            </Tip>
          )}
          <Tip label={t("collapsePane")} keys="Ctrl+B">
            <button
              ref={collapseButton}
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
    </>
  );
}
