import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import { useImportShortcut } from "./useImportShortcut";
import { useInspectorShortcut } from "./useInspectorShortcut";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { type ImportControl } from "../library/ImportMenu";
import { fitPanes, inspectorFloats, isNarrow, useFloatEscape, usePaneFold, useWidth } from "../shell/paneFit";
import { usePanelSlide } from "../shell/usePanelSlide";
import { SheetDesk } from "../shell/WindowSheets";
import { TaggingActivity } from "../tagging/TaggingActivity";
import { useToast } from "../ui/Toast";
import { scopeKey, Wall, type WallHandle, type BrowserCard } from "../wall/Wall";
import { coversSelection, useStackSetsSetting, viewedPage } from "../wall/imageSets";
import type { SelectAllCards } from "../wall/wallShared";
import { WallFloats } from "../wall/WallFloats";
import { focusWallCard } from "../wall/wallFocus";
import { WallMenu } from "../wall/WallMenu";
import { SelectionActionGate } from "../wall/SelectionActionGate";
import { WallEmptyAction } from "./WallEmptyAction";
import { useWallActions } from "../wall/useWallActions";
import { useViewerFlight } from "../viewer/ViewerFlight";
import { useBrowseResults } from "./useBrowseResults";
import { useLibraryEvents } from "./useLibraryEvents";
import { useCardRequest, useReferenceRequest } from "./useReferenceRequest";
import { useSearchTree } from "./useSearchTree";
import { useWorkspaceError } from "./useWorkspaceError";
import { useShowUnfinishedTagging } from "./useShowUnfinishedTagging";
import { useViewerStep } from "./useViewerStep";
import { WorkspaceInspector } from "./WorkspaceInspector";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import { useWorkspaceInspector } from "./useWorkspaceInspector";
import { wallFloatBar } from "./wallFloatBar";
import { ViewerLayer } from "./ViewerLayer";
import { WorkspaceTopbar } from "./WorkspaceTopbar";
import type { WorkspaceProps } from "./workspaceProps";

/**
 * 同一工作区浏览所有已登记资料库。没有“窗口打开的资料库”（ADR-0008）：资料库只来自卡片、浏览范围
 * 或画师的明确选择，后端按需切换可写句柄不影响这里的任何状态。
 */
export function LibraryWorkspace({
  captureRequest,
  onCaptureRequestHandled,
  referenceRequest,
  cardRequest = null,
  section,
  paneOpen,
  onPaneToggle,
  onPaneOpen,
  onOpenBrowse,
  libraryControls,
  hidden,
  safe,
  safeModeScope,
  onSafeChanged,
  showApproxSource,
  keepSelectionOnSafe,
  inspectorWidth,
  density,
  onDensity: setDensity,
  onInspectorWidth,
  inspectorShown,
  onInspectorShown,
  onLibraryRemoved,
  onLibraryRestore,
  onOpenTaggingSettings,
  unfinishedTaggingRequest = 0,
}: WorkspaceProps) {
  const { t } = useTranslation(["workspace", "viewer"]);
  const keepSelectionOnSafeRef = useRef(keepSelectionOnSafe);
  keepSelectionOnSafeRef.current = keepSelectionOnSafe;
  const toast = useToast();
  const [sources, setSources] = useState<WorkspaceCard | null>(null);
  const [loadedCards, setLoadedCards] = useState<BrowserCard[]>([]);
  const [workspaceScope, setScopeState] = useState<WorkspaceScope>({ kind: "all" });
  // 选文件夹总是连同子文件夹一起看（#608 取消了“含子文件夹”开关）：哪里来的文件夹范围都在这里换成整支。
  const setWorkspaceScope = useCallback((next: WorkspaceScope) => setScopeState(withSubfolders(next)), []);
  const [reloadKey, setReloadKey] = useState(0);
  /** 图片墙上 Ctrl+滚轮缩放中的预览值（#111），滑条跟着走。 */
  const [zoomPreview, setZoomPreview] = useState<number | null>(null);
  const [resultCount, setResultCount] = useState<number | null>(null);
  const wall = useRef<WallHandle>(null);
  const canActOnSelection = useCallback(() => wall.current?.canActOnSelection() ?? true, []);
  const scope: BrowseScope = workspaceScope.kind === "library" ? workspaceScope.scope : { kind: "all" };
  const choiceVersion = useRef(0);
  const [{ ids: selected, version }, publishSelection] = useState(() => ({ ids: new Set<string>(), version: 0 }));
  // Revoke pending actions at the time of the choice, even if the same IDs are chosen again.
  const setSelected = useCallback((next: SetStateAction<Set<string>>) => {
    const version = ++choiceVersion.current;
    publishSelection(({ ids }) => ({ ids: typeof next === "function" ? next(ids) : next, version }));
  }, []);
  const [selectAllCards, setSelectAllCards] = useState<SelectAllCards>(() => new Map());
  const staleSelection = useMemo(
    () => selectAllCards.size > 0 && !coversSelection(selectAllCards, selected),
    [selectAllCards, selected],
  );
  if (staleSelection) setSelectAllCards(new Map());
  const stacking = useStackSetsSetting(() => setSelected(new Set()));
  const [viewing, setViewing] = useState<BrowserCard | null>(null);
  const wallHost = useRef<HTMLDivElement>(null);
  const flight = useViewerFlight({ viewing, safe, host: wallHost, instant: hidden || !!captureRequest });
  /** 查看器打开时即进入框选（图片墙右键“框选局部钉住”或 F1）。 */
  const [viewCrop, setViewCrop] = useState(false);
  // 查看器关上时框选跟着收起（在渲染中，不留一帧）。
  if (!viewing && viewCrop) setViewCrop(false);
  const importControl = useRef<ImportControl>(null);
  useImportShortcut(importControl, hidden);
  // 有截图请求时关掉查看器与来源面板；在渲染中比较，截图请求到的这一帧就不再画查看器。
  const [handledCapture, setHandledCapture] = useState(captureRequest);
  if (handledCapture !== captureRequest) {
    setHandledCapture(captureRequest);
    if (captureRequest) {
      setViewing(null);
      setSources(null);
    }
  }
  const openReference = (card: BrowserCard) => {
    setViewCrop(false);
    setViewing(card);
  };
  useReferenceRequest(referenceRequest, safe, openReference);
  useCardRequest(cardRequest, openReference);
  /**
   * 词表代次：词表、图片或安全模式变化时递增，重新解析条件、重新取得候选（标签可能改名、
   * 删除、新增了叫法，或在安全模式下被封印）。与后端 Search 缓存的修订号和安全模式对应。
   */
  const [vocabularyKey, setVocabularyKey] = useState(0);
  const viewerOpen = viewing !== null;
  const errorHandler = useRef<(error: unknown) => void>(() => {});
  const { status, recheck, invalidate, pager } = useBrowseResults({
    safe,
    onError: (error) => errorHandler.current(error),
    selected,
    viewerOpen,
    closeViewer: () => {
      flight.cut();
      setViewing(null);
    },
    clearSources: () => setSources(null),
    applySelection: (ids, reason) => {
      if (reason === "prune")
        publishSelection((current) => (current.version === version ? { ...current, ids } : current));
      else setSelected(ids);
    },
    setResultCount,
    setReloadKey,
    setVocabularyKey,
  });
  const onError = useWorkspaceError(toast, invalidate);
  errorHandler.current = onError;
  const safeChanged = useRef(onSafeChanged);
  safeChanged.current = onSafeChanged;
  const { viewingIndex, step, loaded } = useViewerStep({ viewing, setViewing, loadedCards, resultCount, wall });
  /** 序号在飞回途中留着：顶栏淡出时不跳动。 */
  const viewerPosition = useRef<{ index: number; total: number } | undefined>(undefined);
  if (viewing)
    viewerPosition.current =
      viewingIndex < 0 ? undefined : { index: viewingIndex, total: Math.max(resultCount ?? 0, loaded) };

  // 视角一变就在这次渲染里推进重读序号（#183）：图片墙的重新浏览与视角变化在同一次提交里、
  // 先于这里的状态与侧栏刷新发出。后端让这些查询排队用同一组资源，浏览排在后面要多等上百毫秒。
  // 旧视角还在路上的浏览由图片墙按视角作废。
  const [reloadedFor, setReloadedFor] = useState(safe);
  if (reloadedFor !== safe) {
    setReloadedFor(safe);
    setReloadKey((k) => k + 1);
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies(safe): 切换安全模式时报一次视角变化
  useEffect(() => {
    // 用户偏好：默认切换即清空；保留时由重读后的修剪去掉新视角里看不到的图。
    invalidate({ kind: "lensChanged", keepSelection: keepSelectionOnSafeRef.current });
  }, [safe, invalidate]);
  useLibraryEvents({ toast, invalidate, safeChanged, keepSelectionOnSafeRef });

  const { search, changeSearch, tree, treeSafe, searching } = useSearchTree({
    safe,
    vocabularyKey,
    onError,
    setReloadKey,
    invalidate,
  });

  const actionGate = useMemo(
    () => ({
      canAct: canActOnSelection,
      view: JSON.stringify([workspaceScope, search, safe, safeModeScope, stacking.on, hidden, section]),
    }),
    [canActOnSelection, workspaceScope, search, safe, safeModeScope, stacking.on, hidden, section],
  );
  // A library write can change visible references while the artist's selection stays the same.
  const gateWithRevision = useMemo(
    () => ({ ...actionGate, previewRevision: JSON.stringify([status?.revision, reloadKey]) }),
    [actionGate, status?.revision, reloadKey],
  );
  const activeSelection = useRef<{ selected: Set<string>; view: typeof actionGate } | null>(null);
  useLayoutEffect(() => {
    activeSelection.current = { selected, view: actionGate };
    return () => {
      activeSelection.current = null;
    };
  }, [selected, actionGate]);
  const selectionIsCurrent = (completed?: ReadonlySet<string>) => {
    const active = activeSelection.current;
    if (!active || choiceVersion.current !== version || active.view !== actionGate) return false;
    const current = active.selected;
    if (current === selected) return true;
    if (!completed?.size && current.size !== selected.size) return false;
    const ids = current.values();
    for (const id of selected) {
      // A refresh may already have pruned a confirmed deletion from this selection.
      if (completed?.has(id) && !current.has(id)) continue;
      if (id !== ids.next().value) return false;
    }
    return ids.next().done === true;
  };
  const clearCurrentSelection = (completed?: ReadonlySet<string>) => {
    if (selectionIsCurrent(completed)) setSelected(new Set());
  };

  const showUnfinishedTagging = useShowUnfinishedTagging({
    request: unfinishedTaggingRequest,
    onOpenBrowse,
    changeSearch,
    setWorkspaceScope,
  });

  // 窄窗口里侧栏与详情面板按余量一起让位，主区不低于 300（#274）。
  const [appBody, setAppBody] = useState<HTMLDivElement | null>(null);
  const bodyWidth = useWidth(appBody);
  const inspectorFloating = inspectorFloats(bodyWidth);
  const inspector = useWorkspaceInspector({
    selected,
    setSelected,
    loadedCards,
    selectAllCards,
    workspaceScope,
    sources,
    setSources,
    hidden,
    viewing,
    inspectorWidth,
    inspectorShown,
    onInspectorShown,
    fitPanel: (width) =>
      inspectorFloating
        ? Math.min(width, bodyWidth)
        : fitPanes(bodyWidth, width, paneOpen && !isNarrow(bodyWidth, width)).inspector,
  });
  const {
    selectionLibrary,
    selectedCards,
    inspected,
    panelIds,
    inspectorOpen,
    draggedWidth,
    toggleInspector,
    openSources,
  } = inspector;
  useInspectorShortcut(toggleInspector, hidden || viewing !== null);
  const restoreInspectorFocus = useCallback(() => {
    if (focusWallCard(wallHost.current)) return;
    const label = t("viewer:tools.showInspector");
    window.setTimeout(() => {
      const button = [...(appBody?.querySelectorAll<HTMLButtonElement>(".topbar button") ?? [])].find(
        (candidate) => candidate.getAttribute("aria-label") === label,
      );
      button?.focus({ preventScroll: true });
    }, 0);
  }, [appBody, t]);
  useFloatEscape(inspectorOpen && inspectorFloating, inspector.closeInspector, {
    pane: "inspector",
    disabled: hidden || viewerOpen,
    focusWithin: inspector.inspectorElement,
    restoreFocus: restoreInspectorFocus,
  });
  const [sidebarElement, setSidebarElement] = useState<HTMLElement | null>(null);
  const panes = usePaneFold({
    body: bodyWidth,
    inspector: inspectorOpen ? inspector.panelWidth : 0,
    paneOpen,
    onPaneOpen,
  });
  // 面板开合时图片墙一开始就按终点宽度排，卡片随面板一起滑到位；浮在墙上的侧栏不占墙的宽度。
  // 窄窗口里两边会一起让位或收回，变化一并算进终点。
  const panelSlide = usePanelSlide([
    { element: sidebarElement, finalWidth: panes.floating ? null : panes.sidebar },
    {
      element: inspector.inspectorElement,
      finalWidth: inspectorFloating ? null : inspectorOpen ? inspector.shownWidth : 0,
    },
  ]);

  // 图片墙的右键菜单与卡片快捷键（#102）。
  const { actions: wallActions, dialogs: wallDialogs } = useWallActions({
    safe,
    canActOnSelection,
    selectionIsCurrent,
    onError: toast.error,
    // 从整摞打开查看器（#418）：看它的第 1 页，左右先在这一摞里翻，翻完接着墙上的下一格。
    onOpen: (card) => {
      setViewCrop(false);
      setViewing(viewedPage(card));
    },
    onCrop: (card) => {
      setViewCrop(true);
      setViewing(viewedPage(card));
    },
    onInspect: (card) => openSources(card as WorkspaceCard),
    onChanged: () => invalidate({ kind: "contentEdited" }),
    removeCards: (cards) => {
      const putBack = wall.current?.remove(cards.map((card) => card.id));
      return (failed) => putBack?.(failed.map((card) => card.id));
    },
    onClearSelection: clearCurrentSelection,
    importFrom: (source) => importControl.current?.[source](),
    importClipboard: async () => {
      await importControl.current?.clipboard();
    },
    onNotice: (message) => {
      toast.show({ title: message, tone: "success" });
    },
    selectAll: () => wall.current?.selectAll(),
    setDensity,
  });

  return (
    <SelectionActionGate value={gateWithRevision}>
      <SheetDesk
        frame={{ hidden }}
        ref={setAppBody}
        data-viewer-flying={flight.dim || undefined}
        style={{ "--sidebar-width": `${panes.sidebar}px` } as CSSProperties}
      >
        {panes.floating && <div className="pane-scrim" aria-hidden="true" onClick={() => onPaneOpen(false)} />}
        <WorkspaceSidebar
          section={section}
          paneOpen={paneOpen}
          floating={panes.floating}
          paneRef={setSidebarElement}
          onPaneToggle={onPaneToggle}
          libraryControls={libraryControls}
          status={status}
          workspaceScope={workspaceScope}
          safe={safe}
          reloadKey={reloadKey}
          onError={onError}
          onMessage={toast.error}
          recheck={recheck}
          onLibraryRemoved={onLibraryRemoved}
          onLibraryRestore={onLibraryRestore}
          captureRequest={captureRequest}
          onCaptureRequestHandled={onCaptureRequestHandled}
          onScope={(next) => {
            // 查看中在左栏换范围：离开查看器，进入新的范围（#179）。
            setWorkspaceScope(next);
            invalidate({ kind: "scopeChanged" });
            if (panes.floating) onPaneOpen(false);
          }}
        />
        <main className="app-main main">
          <WorkspaceTopbar
            paneOpen={paneOpen}
            onPaneToggle={onPaneToggle}
            safe={safe}
            vocabularyKey={vocabularyKey}
            search={search}
            searching={searching}
            treeSafe={treeSafe}
            tree={tree}
            changeSearch={changeSearch}
            showApproxSource={showApproxSource}
            onError={onError}
            resultCount={resultCount}
            importControl={importControl}
            workspaceScope={workspaceScope}
            setWorkspaceScope={setWorkspaceScope}
            hidden={hidden}
            onOpenBrowse={onOpenBrowse}
            inspectorOpen={inspectorOpen}
            toggleInspector={toggleInspector}
          />
          {/* 图片墙所在的区域：查看器盖在这里（#179），左栏、顶栏与详情侧栏照常可用。 */}
          <div className="wall-host" ref={wallHost}>
            <Wall
              ref={wall}
              density={density}
              onDensityPreview={setZoomPreview}
              onDensityCommit={(value) => {
                setZoomPreview(null);
                setDensity(value);
              }}
              onTotalChange={setResultCount}
              onError={onError}
              key={`${JSON.stringify(workspaceScope)}/${scopeKey(scope)}/${JSON.stringify(tree)}/${stacking.on}`}
              stackSets={stacking.on}
              workspaceScope={workspaceScope}
              onInspectSources={openSources}
              onCardsChange={setLoadedCards}
              browsePager={pager}
              scope={scope}
              conditions={tree}
              reloadKey={reloadKey}
              safeMode={safe}
              holdReflow={draggedWidth !== null}
              settle={panelSlide}
              selected={selected}
              selectAllSnapshot={{ cards: selectAllCards, setCards: setSelectAllCards }}
              onSelectAllStart={() => setSelected((ids) => ids)}
              onSelectionChange={(next) => {
                // 来源按钮打开的整理只对那一张：画师改了选择，面板跟着选择走。
                setSelected(next);
                setSources(null);
              }}
              onOpenImage={(card) => {
                setViewCrop(false);
                setViewing(card);
              }}
              viewerOpen={viewerOpen}
              menu={(target) => (
                <WallMenu
                  target={target}
                  scope={scope}
                  density={density}
                  actions={wallActions}
                  inspectorOpen={inspectorOpen}
                  onToggleInspector={toggleInspector}
                  stackSets={stacking.menu}
                />
              )}
              onCardCommand={(command, cards, point) => {
                if (command === "pin") wallActions.pin(cards, point);
                else if (command === "crop") wallActions.crop(cards[0]);
                else if (command === "copy") {
                  if (cards.length === 1) wallActions.copy(cards[0]);
                  else toast.show({ title: t("copyOneOnly") });
                } else wallActions.edit(cards, [{ kind: "delete" }], true);
              }}
              onPaste={wallActions.importClipboard}
              emptyAction={(empty) => (
                <WallEmptyAction
                  searching={empty}
                  scope={scope}
                  importControl={importControl}
                  onClearConditions={() => changeSearch((prev) => ({ ...prev, conditions: [] }))}
                />
              )}
            />
            {/* 图片墙右下角：打标图标（#144）在图片大小浮岛（#102 方案 C3，与 Ctrl+滚轮缩放成对）的左边。
              选了两张及以上时底部升起多选悬浮栏（#98，#180），右下角收成圆形按钮让位；查看器打开时悬浮栏隐藏。 */}
            <WallFloats
              inspectorElement={inspectorFloating ? inspector.inspectorElement : null}
              tagging={(collapsed) => (
                <TaggingActivity
                  collapsed={collapsed}
                  onOpenSettings={onOpenTaggingSettings}
                  onShowUnfinished={showUnfinishedTagging}
                />
              )}
              density={
                viewerOpen
                  ? null
                  : {
                      value: density,
                      preview: zoomPreview,
                      onPreview: (v) => wall.current?.previewDensity(v),
                      onCommit: setDensity,
                    }
              }
              bar={wallFloatBar({
                inspected,
                hidden,
                viewerOpen,
                selectionLibrary,
                panelIds,
                scope,
                selectionIsCurrent,
                onClear: clearCurrentSelection,
                reloadKey,
                onError,
                safe,
                selectedCards,
                wallActions,
              })}
            />
            <ViewerLayer
              flight={flight}
              viewing={viewing}
              setViewing={setViewing}
              reloadKey={reloadKey}
              viewerPosition={viewerPosition}
              step={step}
              viewCrop={viewCrop}
              inspectorOpen={inspectorOpen}
              toggleInspector={toggleInspector}
              scope={scope}
              wallActions={wallActions}
            />
            {flight.flier}
          </div>
        </main>
        {!hidden && (
          <WorkspaceInspector
            inspector={inspector}
            floating={inspectorFloating}
            status={status}
            safe={safe}
            safeModeScope={safeModeScope}
            reloadKey={reloadKey}
            vocabularyKey={vocabularyKey}
            clearCurrentSelection={clearCurrentSelection}
            selectionIsCurrent={selectionIsCurrent}
            onError={onError}
            onInspectorWidth={onInspectorWidth}
          />
        )}
      </SheetDesk>
      {wallDialogs}
    </SelectionActionGate>
  );
}

/** 只看文件夹本身的范围换成连同子文件夹（#608）。 */
export function withSubfolders(scope: WorkspaceScope): WorkspaceScope {
  return scope.kind === "library" && scope.scope.kind === "folder"
    ? { ...scope, scope: { kind: "folderTree", id: scope.scope.id } }
    : scope;
}
