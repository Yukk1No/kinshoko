import { commands } from "./bindings/commands";
import * as smartFolders from "./state/smartFolders";
import { NavigationContext, useNavigationHistory } from "./shell/useNavigationHistory";
import { ArtistJump } from "./subscriptions/artistJump";
import { useCaptureSources } from "./desktop/captureSources";
import { EmptyWorkspace } from "./shell/EmptyWorkspace";
import { DEFAULT_SAFE_MODE_SCOPE } from "./shell/safeLens";
import { useSafeMode } from "./shell/useSafeMode";
import { SafeIntentContext } from "./shell/safeIntent";
import { SaveDestinationProvider } from "./library/SaveDestination";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import { i18n } from "./i18n";
import { ToastProvider, useToast } from "./ui/Toast";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { MainSettingsDialog } from "./shell/MainSettingsDialog";
import type { GuideStep } from "./bindings/GuideStep";
import type { AppInfo } from "./bindings/AppInfo";
import type { ShellSettingsView } from "./bindings/ShellSettingsView";
import type { LibraryInfo } from "./bindings/LibraryInfo";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import { openLastLibrary, registerLibrary, changeSetting } from "./ipc";
import { useBackendMirror } from "./ipc/useBackendMirror";
import { workspaceStatusKey, workspaceStatusMirror } from "./state/library";
import { onboardingMirror } from "./state/onboarding";
import { useOpenInKinshoko } from "./desktop/openInKinshoko";
import { useCaptureRequest } from "./shell/useCaptureRequest";
import { useReferenceNavigation } from "./shell/useReferenceNavigation";
import { DeskViewGeneration, useDeskViewGeneration } from "./desktop/desktopMirrors";
import { useDeskGroupStarted } from "./desktop/useDeskGroupStarted";
import { CreateLibraryDialog } from "./library/CreateLibrary";
import { LegacyNameMigrationNotice, LegacyNameWizard } from "./library/LegacyNameMigrationPanel";
import { EagleSmartFolderReports } from "./library/EagleSmartFolderReport";
import { GuideHost } from "./guide/GuideHost";
import { GuideOpening } from "./guide/GuideOpening";
import { LibraryPicker } from "./library/LibraryPicker";
import { LibraryMaintenance } from "./library/LibraryMaintenance";
import { Rail, type Section } from "./shell/Rail";
import { UiScaleContext } from "./shell/uiScale";
import { useUiScaleChoice } from "./shell/useUiScaleChoice";
import type { SettingsTab } from "./settings/settingsTabs";
import { createShellSettings } from "./shell/useShellSettings";
import { PackageHost } from "./backup/PackageHost";
import { BackupReminder } from "./settings/Backup";
import { UpdateNotice } from "./Update";
import { RuntimeNotice } from "./RuntimeSupport";
import type { TagDisplay } from "./bindings/TagDisplay";
import { DEFAULT_TAG_DISPLAY } from "./tags/tagConfidence";
import { TagDisplayContext } from "./tags/TagDisplayContext";
import { OpenTagNameSettings } from "./tags/TagNameSettings";

import { RecoverableWorkspace } from "./workspace/RecoverableWorkspace";
import { RecoveryPage } from "./shell/RecoveryPage";
import { RecoveryDialog } from "./ui/Recovery";
import { markStartup } from "./startupTiming";
import { releaseStartup, startupLibraryOpened } from "./startupGate";
import { logFailure } from "./runLog";
import { StartupSplash } from "./shell/StartupSplash";
import { TaggingFeedbackProvider } from "./tagging/TaggingFeedbackProvider";
import { LoginExpiredNotice, SubscriptionSection, useSubscriptionSection } from "./subscriptions/SubscriptionSection";
import { OpenCollectedContext, useOpenCollected } from "./pixiv/openCollected";
import { usePageSwap } from "./shell/usePageSwap";
import { useMainPageKeymap } from "./shell/useMainPageKeymap";
import { PaneOpenContext } from "./shell/paneFit";
import { errorText } from "./ipc/commandError";

export function App() {
  const [paneOpen, setPaneOpen] = useState(true);
  return (
    <ToastProvider>
      <PaneOpenContext value={paneOpen}>
        <MainWindow setPaneOpen={setPaneOpen} />
      </PaneOpenContext>
    </ToastProvider>
  );
}

const Workspace = memo(RecoverableWorkspace);

// 翻页会交回完整的修订快照。把镜像订阅留在这里，主窗口只关心是否还有图库。
function LibraryPresence({
  safe,
  setHasProviders,
}: {
  safe: boolean;
  setHasProviders: Dispatch<SetStateAction<boolean | undefined>>;
}) {
  const { value, error } = useBackendMirror(workspaceStatusMirror, workspaceStatusKey(safe));
  useEffect(() => {
    if (value !== null) setHasProviders(value.libraries.length > 0);
    // 读不到时进工作区，由它显示读取错误。
    else if (error !== null) setHasProviders((known) => known ?? true);
  }, [value, error, setHasProviders]);
  return null;
}

const MainWindow = memo(function MainWindow({ setPaneOpen }: { setPaneOpen: Dispatch<SetStateAction<boolean>> }) {
  useCaptureSources(() => [], -100);
  const toast = useToast();
  useDeskGroupStarted();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  /** 设置打开时先显示的分页：状态栏打开通用，打标图标打开自动标签（#144）。 */
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [settingsTagFocus, setSettingsTagFocus] = useState<string | undefined>(undefined);
  const [settingsPage, setSettingsPage] = useState<"guide">();
  const openSettings = useCallback((tab: SettingsTab, tagFocus?: string, page?: "guide") => {
    setSettingsTab(tab);
    setSettingsTagFocus(tagFocus);
    setSettingsPage(page);
    setShowSettings(true);
  }, []);
  const openTagNameSettings = useCallback((catalogId: string) => openSettings("tags", catalogId), [openSettings]);
  /** 确认旧名称向导：通知或设置 › 标签打开，叠在当前界面上。 */
  const [nameWizard, setNameWizard] = useState(false);
  /** 设置 › 自动标签里的“查看”（#475）：每按一次加一，图片墙筛出没有完成自动标签的图。 */
  const [unfinishedRequest, setUnfinishedRequest] = useState(0);
  /** 开机遮罩退场后才弹打标结果；通知与圆钮见 TaggingFeedbackProvider（#175）。 */
  const [splashGone, setSplashGone] = useState(false);
  const [section, setSection] = useState<Section>("browse");
  /** 订阅页翻上来的那一小段里图片页还看得见：它的侧栏停在原来那一页，不跟着变成订阅。 */
  const librarySection = useRef<Section>("browse");
  if (section !== "subscriptions") librarySection.current = section;
  const {
    request: captureRequest,
    handled: collectionHandled,
    requestCapture,
  } = useCaptureRequest(() => {
    setSection("captures");
    setPaneOpen(true);
  });
  const openBrowse = useCallback(() => {
    setSection("browse");
    setPaneOpen(true);
  }, [setPaneOpen]);
  /** 启动时后端打开上次的资料库（成功或失败）之后才进工作区。打开了哪个是后端细节（ADR-0008）。 */
  const [opened, setOpened] = useState(false);
  const ready = splashGone && opened;
  const subscriptions = useSubscriptionSection(section, setSection, ready);
  const hasSubscriptionPage = subscriptions.page !== null;
  const swap = usePageSwap(hasSubscriptionPage);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  /** undefined：还没读到登记。 */
  const [hasProviders, setHasProviders] = useState<boolean | undefined>(undefined);
  const [openError, setOpenError] = useState<string | null>(null);
  const [inspectorWidth, setInspectorWidthState] = useState<number | undefined>(undefined);
  const [inspectorShown, setInspectorShownState] = useState(false);
  const inspectorChosen = useRef(false);
  /** `keepInspector`：启动时读到的快照回得晚，画师这次已亲手开合过详情面板，就不拿它盖回去。 */
  const acceptShellSettings = useCallback((view: ShellSettingsView, keepInspector = false) => {
    setInspectorWidthState(view.inspectorWidth);
    if (!keepInspector) setInspectorShownState(view.inspectorOpen);
  }, []);
  const [shellSettingsStore] = useState(() => createShellSettings(acceptShellSettings));
  /**
   * 只读的几项直接取已接受的设置，读到之前用默认值：相近标签来源标记（默认不显示）、
   * 切换安全模式时保留选择、标签外观（#160，详情面板与查看器从上下文读取，设置一改立即生效）。
   */
  const settingsState = useSyncExternalStore(shellSettingsStore.subscribe, shellSettingsStore.state);
  const settingsView = settingsState.view;
  const changeDensity = shellSettingsStore.changeWallDensity;
  const density = settingsState.densityDraft ?? settingsView?.wallDensity ?? 240;
  const showApproxSource = settingsView?.showApproxSource ?? false;
  const keepSelectionOnSafe = settingsView?.keepSelectionOnSafeMode ?? false;
  const safeModeScope = settingsView?.safeModeScope ?? DEFAULT_SAFE_MODE_SCOPE;
  const tagDisplay: TagDisplay = settingsView?.tagDisplay ?? DEFAULT_TAG_DISPLAY;
  /** 详情面板宽度先在界面上生效，再写进本设备设置。 */
  const changeInspectorWidth = useCallback((width: number) => {
    setInspectorWidthState(width);
    // 忽略失败：只是下次不记得。
    void changeSetting({ kind: "inspectorWidth", width }).catch(() => {});
  }, []);
  /** 详情面板的开合同样先生效再写设置。 */
  const changeInspectorShown = useCallback((open: boolean) => {
    inspectorChosen.current = true;
    setInspectorShownState(open);
    // 忽略失败：只是下次不记得。
    void changeSetting({ kind: "inspectorOpen", open }).catch(() => {});
  }, []);
  const { uiScalePercent, uiScaleWriting, acceptUiScale, chooseUiScale } = useUiScaleChoice(toast);
  const { safe, lensSafe, acceptSafe, toggleSafe, safeToggles } = useSafeMode();
  const deskGeneration = useDeskViewGeneration(safe === lensSafe ? lensSafe : null, safeToggles);
  /** 订阅页“在图库里查看”（#956）解析好的参考图：切回图片页，在查看器里直接打开，不再读一次。 */
  const [cardRequest, setCardRequest] = useState<{ card: WorkspaceCard; stamp: number } | null>(null);
  const openCollected = useOpenCollected({
    safe: lensSafe,
    here: hasSubscriptionPage,
    open: (card) => {
      // 同一次提交：图片页的筛选、文件夹与侧栏都不动，查看器打开这张图。
      setSection("browse");
      setCardRequest((last) => ({ card, stamp: (last?.stamp ?? 0) + 1 }));
    },
  });

  const { referenceRequest, openPinnedReference, showCollectedCapture } = useReferenceNavigation(setSection);

  // 钉图菜单“在 Kinshoko 中打开”（#106）：参考图在查看器里打开，截图在截图侧栏里找出那一张（#149）。
  useOpenInKinshoko((request) => {
    if (request.kind === "capture") requestCapture("reveal", request.captureId);
    else openPinnedReference(request.libraryId, request.imageId);
  });

  useEffect(() => {
    let alive = true;
    commands.app.appInfo().then(
      (value) => alive && setInfo(value),
      (e) => logFailure("appInfo", e),
    );
    // 读取排在之前提交的写入之后、之后提交的写入之前（settingsSubmitter），所以读回的不会比设置页交来的旧。
    void shellSettingsStore.load().then((result) => {
      const view = shellSettingsStore.state().view;
      if (alive && result.ok && view) acceptShellSettings(view, inspectorChosen.current);
    });
    commands.app.uiScale().then(
      (saved) => {
        if (alive && typeof saved === "number" && !uiScaleWriting.current) acceptUiScale(saved);
      },
      () => undefined,
    );
    openLastLibrary().then(
      () => {
        markStartup("libraryOpened");
        startupLibraryOpened();
        if (alive) setOpened(true);
      },
      (e) => {
        // 打不开就不等首屏：进主界面，由图库选择页处理。
        releaseStartup();
        if (!alive) return;
        setOpenError(errorText(e));
        setOpened(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [acceptShellSettings, acceptUiScale, shellSettingsStore, uiScaleWriting]);

  // 上次的图库打不开：报告一次，留到画师确认（原常驻横幅，#98）。
  useEffect(() => {
    if (!openError) return;
    const id = toast.error(i18n.t("shell:openFailed", { error: openError }));
    return () => toast.close(id);
  }, [openError, toast]);

  useMainPageKeymap({
    setSection,
    setPaneOpen,
    subscriptionsOn: () => subscriptions.onRef.current,
  });

  const changed = useCallback(
    (added: LibraryInfo | null) => {
      if (added) setHasProviders(true);
      // 登记变化后让镜像重读：有没有图库以读回的真相为准。
      workspaceStatusMirror.invalidate(workspaceStatusKey(lensSafe));
      setOpenError(null);
      setShowCreate(false);
    },
    [lensSafe],
  );
  const removed = useCallback(() => changed(null), [changed]);
  const restore = useCallback(async (root: string) => changed(await registerLibrary(root)), [changed]);
  const libraryControls = useMemo(
    () => <LibraryPicker ready={opened} onChanged={changed} onCreate={() => setShowCreate(true)} blocked={creating} />,
    [opened, changed, creating],
  );
  // 还没有图库时新建是整页引导；已有图库时是对话框，图片墙留着（#442）。
  const createPage = showCreate && !hasProviders;
  const empty = hasProviders === false || createPage;
  // 没有图片墙可等（还没有图库）：加载页直接放行（#338）。
  useEffect(() => {
    if (opened && empty) releaseStartup();
  }, [opened, empty]);
  // 新手教程：还没有图库时是开场整页，有了图库以后由主窗口里的教程卡接着（src/guide/）。
  const { value: guide } = useBackendMirror(onboardingMirror, "guide");
  const [practice, setPractice] = useState<{ step: GuideStep | null } | null>(null);
  const practise = useCallback((step: GuideStep | null) => {
    setShowSettings(false);
    setPractice({ step });
  }, []);
  const browseForGuide = useCallback(() => {
    setShowSettings(false);
    setSection("browse");
  }, []);
  const navigation = useNavigationHistory(
    section,
    setSection,
    lensSafe,
    safeToggles,
    safeModeScope,
    subscriptions.status,
    showSettings || showCreate || nameWizard || safe !== lensSafe,
    smartFolders,
    (error) => toast.error(errorText(error)),
  );
  const shell = (
    <UiScaleContext value={uiScalePercent / 100}>
      <TagDisplayContext value={tagDisplay}>
        <OpenTagNameSettings value={openTagNameSettings}>
          <SaveDestinationProvider
            safe={lensSafe}
            enabled={opened || showSettings || showCreate || section !== "browse"}
          >
            <div className="app app-shell">
              <LibraryPresence safe={lensSafe} setHasProviders={setHasProviders} />
              <div className="rail-slot">
                <Rail
                  section={section}
                  safeMode={safe}
                  onSafeMode={toggleSafe}
                  onSection={(next) => {
                    if (next === section) setPaneOpen((open) => !open);
                    else {
                      setSection(next);
                      setPaneOpen(true);
                    }
                  }}
                  onSettings={() => {
                    if (showSettings) setShowSettings(false);
                    else openSettings("general");
                  }}
                  subscriptions={subscriptions.rail}
                />
              </div>
              <div className="app-column" data-swap-over={swap.over || undefined}>
                <SafeIntentContext value={safeToggles}>
                  {opened && (
                    <Workspace
                      resetKey={`${opened}:${empty}:${librarySection.current}`}
                      captureRequest={captureRequest}
                      onCaptureRequestHandled={collectionHandled}
                      onOpenReference={showCollectedCapture}
                      referenceRequest={referenceRequest}
                      cardRequest={cardRequest}
                      section={empty ? "browse" : librarySection.current}
                      returnActive={section !== "subscriptions"}
                      swapUnder={swap.under}
                      onPaneOpen={setPaneOpen}
                      onOpenBrowse={openBrowse}
                      libraryControls={libraryControls}
                      hidden={empty || (hasSubscriptionPage && swap.phase !== "in")}
                      safe={lensSafe}
                      safeModeScope={safeModeScope}
                      onSafeChanged={acceptSafe}
                      showApproxSource={showApproxSource}
                      keepSelectionOnSafe={keepSelectionOnSafe}
                      inspectorWidth={inspectorWidth}
                      density={density}
                      onDensity={changeDensity}
                      onInspectorWidth={changeInspectorWidth}
                      inspectorShown={inspectorShown}
                      onInspectorShown={changeInspectorShown}
                      onLibraryRemoved={removed}
                      onLibraryRestore={restore}
                      unfinishedTaggingRequest={unfinishedRequest}
                    />
                  )}
                </SafeIntentContext>
                <OpenCollectedContext value={openCollected}>
                  <ErrorBoundary
                    surface="subscriptions"
                    resetKey={`${section}:${hasSubscriptionPage}`}
                    fallback={({ retry }) =>
                      subscriptions.page && (
                        <RecoveryPage retry={retry} frame={{ "data-swap": swap.phase === "in" ? "in" : undefined }} />
                      )
                    }
                  >
                    <SubscriptionSection
                      subscriptions={subscriptions}
                      swap={swap.phase}
                      safe={lensSafe}
                      onOpenSettings={() => openSettings("subscriptions")}
                      density={{ value: density, onCommit: changeDensity }}
                      inspector={{
                        shown: inspectorShown,
                        onShown: changeInspectorShown,
                        width: inspectorWidth,
                        onWidth: changeInspectorWidth,
                      }}
                    />
                  </ErrorBoundary>
                </OpenCollectedContext>
                {empty && !subscriptions.page && (
                  <ErrorBoundary
                    surface="empty-workspace"
                    resetKey={`${section}:${createPage}:${hasProviders}`}
                    fallback={({ retry }) => <RecoveryPage retry={retry} />}
                  >
                    <EmptyWorkspace
                      hasProviders={hasProviders}
                      section={section}
                      setPaneOpen={setPaneOpen}
                      captureRequest={captureRequest}
                      collectionHandled={collectionHandled}
                      opened={opened}
                      createPage={createPage}
                      changed={changed}
                      setCreating={setCreating}
                      setShowCreate={setShowCreate}
                      creating={creating}
                    />
                  </ErrorBoundary>
                )}
                {showCreate && hasProviders && (
                  <ErrorBoundary
                    surface="create-library-dialog"
                    resetKey={showCreate}
                    fallback={({ retry }) => (
                      <RecoveryDialog
                        open
                        retry={retry}
                        onClose={() => {
                          setCreating(false);
                          setShowCreate(false);
                        }}
                      />
                    )}
                  >
                    <CreateLibraryDialog
                      opens
                      onClose={() => setShowCreate(false)}
                      onCreated={changed}
                      onBusyChange={setCreating}
                    />
                  </ErrorBoundary>
                )}
                <ErrorBoundary
                  surface="settings-dialog"
                  resetKey={`${showSettings}:${settingsTab}`}
                  fallback={({ retry }) => (
                    <RecoveryDialog open={showSettings} retry={retry} onClose={() => setShowSettings(false)} />
                  )}
                >
                  <MainSettingsDialog
                    open={showSettings}
                    onOpenChange={setShowSettings}
                    version={info && `${info.productName} ${info.version}`}
                    hasLibrary={!!hasProviders}
                    initialTab={settingsTab}
                    initialTagFocus={settingsTagFocus}
                    initialSubpage={settingsPage}
                    safe={safe}
                    lensSafe={lensSafe}
                    onSafeMode={toggleSafe}
                    settings={shellSettingsStore}
                    uiScale={uiScalePercent}
                    onUiScale={(percent) => void chooseUiScale(percent)}
                    subscriptions={subscriptions.settings}
                    onPractise={practise}
                    onShowUnfinishedTagging={() => {
                      setShowSettings(false);
                      setUnfinishedRequest((n) => n + 1);
                    }}
                  />
                </ErrorBoundary>
                <ErrorBoundary
                  surface="legacy-name-wizard"
                  resetKey={nameWizard}
                  fallback={({ retry }) => (
                    <RecoveryDialog open={nameWizard} retry={retry} onClose={() => setNameWizard(false)} />
                  )}
                >
                  <LegacyNameWizard open={nameWizard} onOpenChange={setNameWizard} />
                </ErrorBoundary>
                <PackageHost restoreSettings={shellSettingsStore.restore} />
                {opened && (
                  <>
                    <RuntimeNotice hidden={showSettings} onOpen={() => openSettings("diag")} />
                    <LegacyNameMigrationNotice
                      safe={lensSafe}
                      enabled={!!hasProviders}
                      hidden={showSettings || nameWizard}
                      onOpen={() => setNameWizard(true)}
                    />
                    <EagleSmartFolderReports safe={lensSafe} hidden={showSettings || nameWizard} />
                    <LoginExpiredNotice subscriptions={subscriptions} hidden={showSettings} />
                    <UpdateNotice />
                    <BackupReminder />
                  </>
                )}
                <ErrorBoundary surface="guide" resetKey={practice} fallback={() => null}>
                  {opened && hasProviders === false && guide?.shouldOpen && <GuideOpening onCreated={changed} />}
                  <GuideHost
                    ready={ready}
                    hasLibrary={!!hasProviders}
                    browsing={section === "browse"}
                    settings={shellSettingsStore}
                    onBrowse={browseForGuide}
                    onMore={() => openSettings("general", undefined, "guide")}
                    practice={practice}
                  />
                </ErrorBoundary>
                <StartupSplash onGone={() => setSplashGone(true)} />
              </div>
            </div>
          </SaveDestinationProvider>
        </OpenTagNameSettings>
      </TagDisplayContext>
    </UiScaleContext>
  );
  return (
    <TaggingFeedbackProvider
      ready={splashGone}
      slot={subscriptions.page ? "subscriptions" : empty ? "empty" : "wall"}
      safe={lensSafe}
      onOpenSettings={() => openSettings("tagging")}
      onShowUnfinished={empty ? null : () => setUnfinishedRequest((n) => n + 1)}
    >
      <ArtistJump
        section={section}
        navigate={setSection}
        onArriveOver={swap.arriveOver}
        status={subscriptions.status}
        safe={lensSafe}
        generation={safeToggles}
        entering={swap.phase === "in"}
        leaving={swap.subscriptionsLeaving}
        onOpenSettings={() => openSettings("subscriptions")}
      >
        <LibraryMaintenance ready={ready} onChanged={changed}>
          <NavigationContext value={navigation}>
            <DeskViewGeneration value={deskGeneration}>{shell}</DeskViewGeneration>
          </NavigationContext>
        </LibraryMaintenance>
      </ArtistJump>
    </TaggingFeedbackProvider>
  );
});
