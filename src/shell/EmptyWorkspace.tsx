import { useWallHost } from "../workspace/useWallHost";
import { FolderOpen, PanelLeftClose } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { CaptureHistoryPanel } from "../desktop/CaptureHistoryPanel";
import { DeskNewGroupButton, ReferenceGroups } from "../desktop/DeskGroupsPanel";
import { CreateLibrary } from "../library/CreateLibrary";
import { LibraryPicker } from "../library/LibraryPicker";
import type { LibraryInfo } from "../bindings/LibraryInfo";
import type { CaptureRequest, CaptureRequestHandled } from "../desktop/captureRequest";
import { Tip } from "../ui/Tip";
import { EmptyState } from "../ui/EmptyState";
import { WinCtrls } from "../ui/WinCtrls";
import { useToast } from "../ui/Toast";
import { errorText } from "../ipc/commandError";
import { usePackageDrop } from "../backup/kinshokoFile";
import type { Section } from "./Rail";
import { SheetDesk, SideSheet } from "./WindowSheets";

type Props = {
  hasProviders: boolean | undefined;
  paneOpen: boolean;
  section: Section;
  setPaneOpen: (open: boolean) => void;
  captureRequest: CaptureRequest | null;
  collectionHandled: CaptureRequestHandled;
  opened: boolean;
  createPage: boolean;
  changed: (added: LibraryInfo | null) => void;
  setCreating: (busy: boolean) => void;
  setShowCreate: (show: boolean) => void;
  creating: boolean;
};

/**
 * 还没有图库（或在新建第一个图库）时的整页。它和图片页铺在同一块桌面（`SheetDesk`）上，
 * 参考组与截图在同一种左边的纸（`SideSheet`）里；收起时只隐藏侧栏，主区的截图仍能看。
 */
export function EmptyWorkspace({
  hasProviders,
  paneOpen,
  section,
  setPaneOpen,
  captureRequest,
  collectionHandled,
  opened,
  createPage,
  changed,
  setCreating,
  setShowCreate,
  creating,
}: Props) {
  const { t } = useTranslation("shell");
  const { setAppBody, attach, preview } = useWallHost(!hasProviders && section === "captures", setPaneOpen);
  const toast = useToast();
  // 换电脑后第一步常是把备份文件拖进来。
  usePackageDrop(opened && !createPage, (error) => toast.error(errorText(error)));
  return (
    <SheetDesk ref={setAppBody}>
      {!hasProviders && section !== "browse" && (
        <SideSheet
          hidden={!paneOpen}
          aria-label={section === "groups" ? t("emptyPane.groups") : t("emptyPane.capturesLabel")}
        >
          <header className="pane-head" data-tauri-drag-region>
            <h2 className="k-title">{section === "groups" ? t("emptyPane.groups") : t("emptyPane.captures")}</h2>
            {section === "groups" && <DeskNewGroupButton />}
            <Tip label={t("emptyPane.collapse")} keys="Ctrl+B">
              <button
                type="button"
                className="k-icon-btn"
                aria-label={t("emptyPane.collapse")}
                data-kubai-trigger
                onClick={() => setPaneOpen(false)}
              >
                <PanelLeftClose size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              </button>
            </Tip>
          </header>
          {section === "groups" ? (
            <ReferenceGroups />
          ) : (
            <CaptureHistoryPanel request={captureRequest} onRequestHandled={collectionHandled} preview={preview} />
          )}
        </SideSheet>
      )}
      <main className="app-main app-main-centered">
        <header className="topbar is-empty" data-tauri-drag-region>
          <span className="k-grow" />
          <WinCtrls />
        </header>
        <div className="wall-host" ref={attach}>
          <div className="library-start-content" inert={preview.id !== null}>
            {!opened ? (
              <EmptyState
                size="page"
                role="status"
                title={t("opening")}
                icon={<FolderOpen size={24} strokeWidth={1.75} trigger="none" />}
              />
            ) : createPage ? (
              <CreateLibrary
                onCreated={changed}
                onBusyChange={setCreating}
                onBack={() => setShowCreate(false)}
                backLabel={t("back")}
              />
            ) : (
              <LibraryPicker
                layout="inline"
                ready={opened}
                onChanged={changed}
                onCreate={() => setShowCreate(true)}
                blocked={creating}
              />
            )}
          </div>
        </div>
      </main>
    </SheetDesk>
  );
}
