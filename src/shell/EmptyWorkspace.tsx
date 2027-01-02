import { useContext, useRef, useState } from "react";
import { ChevronLeft } from "kubai-icons-react/line";
import { GuideOpening } from "../guide/GuideOpening";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { logFailure } from "../runLog";
import { onboardingMirror, updateGuide } from "../state/onboarding";
import { PaneOpenContext } from "./paneFit";
import { useWallHost } from "../workspace/useWallHost";
import { TaggingActivity } from "../tagging/TaggingActivity";
import { useTaggingButtonShown } from "../tagging/TaggingFeedbackProvider";
import { useNoticeAnchor } from "../wall/WallFloats";
import { FolderOpen, PanelLeftClose } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { CaptureHistoryPanel } from "../desktop/CaptureHistoryPanel";
import { ReferenceGroups } from "../desktop/DeskGroupsPanel";
import { CreateLibrary } from "../library/CreateLibrary";
import { LibraryPicker } from "../library/LibraryPicker";
import type { LibraryInfo } from "../bindings/LibraryInfo";
import type { CaptureRequest, CaptureRequestHandled } from "../desktop/captureRequest";
import { Tip } from "../ui/Tip";
import { EmptyState } from "../ui/EmptyState";
import { ScrollArea } from "../ui/ScrollArea";
import { WindowTopbar } from "./WindowTopbar";
import { useToast } from "../ui/Toast";
import { errorText } from "../ipc/commandError";
import { usePackageDrop } from "../backup/kinshokoFile";
import type { Section } from "./Rail";
import { SheetDesk, SideSheet } from "./WindowSheets";

type Props = {
  hasProviders: boolean | undefined;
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
  const { t } = useTranslation(["shell", "guide"]);
  const paneOpen = useContext(PaneOpenContext);
  const { setAppBody, attach, preview } = useWallHost(!hasProviders && section === "captures", setPaneOpen);
  const toast = useToast();
  // 换电脑后第一步常是把备份文件拖进来。
  usePackageDrop(opened && !createPage, (error) => toast.error(errorText(error)));
  const guide = useBackendMirror(onboardingMirror, "guide");
  /** 开场里点了“打开已有图库”：换成原来的欢迎页，能再回开场。 */
  const [elsewhere, setElsewhere] = useState(false);
  const firstRun = guide.value?.shouldOpen === true;
  /** 打开的是以前的图库：用过 Kinshoko 的人，不再自动出教程，设置里随时能开。 */
  const openedExisting = (library: LibraryInfo | null) => {
    if (library && firstRun)
      void updateGuide({ kind: "close" })
        .catch((error) => logFailure("close guide", error))
        .finally(() => changed(library));
    else changed(library);
  };
  const tagging = useTaggingButtonShown().solo;
  const collapse = (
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
  );
  return (
    <SheetDesk ref={setAppBody}>
      {!hasProviders && section !== "browse" && (
        <SideSheet
          hidden={!paneOpen}
          aria-label={section === "groups" ? t("emptyPane.groups") : t("emptyPane.capturesLabel")}
        >
          {section === "groups" ? (
            <ReferenceGroups collapse={collapse} />
          ) : (
            <>
              <header className="pane-head" data-tauri-drag-region="deep">
                <h2 className="k-title">{t("emptyPane.captures")}</h2>
                {collapse}
              </header>
              <CaptureHistoryPanel request={captureRequest} onRequestHandled={collectionHandled} preview={preview} />
            </>
          )}
        </SideSheet>
      )}
      <main className="app-main app-main-centered">
        <WindowTopbar />
        <div className="wall-host" ref={attach}>
          <ScrollArea className="library-start-area">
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
              ) : firstRun && !elsewhere ? (
                <GuideOpening
                  onCreated={changed}
                  onBusyChange={setCreating}
                  onOpenExisting={() => setElsewhere(true)}
                />
              ) : guide.value === null && guide.error === null ? null : (
                <>
                  <LibraryPicker
                    layout="inline"
                    ready={opened}
                    onChanged={openedExisting}
                    onCreate={() => setShowCreate(true)}
                    blocked={creating}
                  />
                  {firstRun && (
                    <button type="button" className="k-btn is-quiet" onClick={() => setElsewhere(false)}>
                      <ChevronLeft size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
                      <span className="k-label">{t("guide:opening.back")}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </ScrollArea>
          {/* 截图大图打开时圆钮让开，不盖住画面。 */}
          {opened && tagging && preview.id === null && <EmptyTagging />}
        </div>
      </main>
    </SheetDesk>
  );
}

/**
 * 没有图库时的打标圆钮（#175）：真有活动或要画师处理（下载模型、出错、不可用等）时才放在右下角，
 * 与图片页同一个位置；通知停在它上面，表单底下多留它的高度。没有图库可查，所以没有“查看这些图”。
 */
function EmptyTagging() {
  const corner = useRef<HTMLDivElement>(null);
  useNoticeAnchor(corner, { rising: false, bar: false, viewer: false }, null, "empty");
  return (
    <div ref={corner} className="k-wall-corner">
      <TaggingActivity slot="empty" />
    </div>
  );
}
