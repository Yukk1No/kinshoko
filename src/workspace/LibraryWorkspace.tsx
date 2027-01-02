import { useGuideWorkspace } from "./useGuideWorkspace";
import { libraryDisplayNames } from "../library/library-path";
import { TrashBarSlot } from "../library/TrashWall";
import { useWorkspaceHistory } from "../shell/useNavigationHistory";
import { isTrashScope } from "../library/trashScope";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useImportShortcut } from "./useImportShortcut";
import { useInspectorFocus, WorkspaceDesk, WorkspaceWall } from "./WorkspacePanes";
import { useFolderJump } from "./useFolderJump";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import { DropGuide } from "../library/DropGuide";
import { type ImportControl } from "../library/ImportMenu";
import { inspectorFloats, isNarrow } from "../shell/paneFit";
import { SlidingMain } from "../shell/WindowSheets";
import { useClearForCaptureRequest, useWallHost } from "./useWallHost";
import { TaggingActivity } from "../tagging/TaggingActivity";
import { useToast } from "../ui/Toast";
import { useLeaving } from "../ui/useLeaving";
import { tokenEasing, tokenMs } from "../wall/core";
import { scopeKey, type WallHandle } from "../wall/Wall";
import { useWallResults } from "../wall/wallResults";
import { useWallExit } from "../wall/exit";
import { HeldWall } from "../wall/HeldWall";
import { useStackSetsSetting, viewedPage } from "../wall/imageSets";
import { FrozenContext } from "./frozenConsumers";
import { useActionGate, useWallChoice, useCurrentChoice } from "./useWallChoice";
import { WallFloats } from "../wall/WallFloats";
import { useWallPickers, WallMenu } from "../wall/WallMenu";
import { WorkspaceActions } from "./WorkspaceActions";
import { LostScopeEmpty, useContainerEmpty, WallEmptyAction } from "./WallEmptyAction";
import { useBlockedLibraries } from "../library/LibraryMaintenance";
import { useWallActions } from "../wall/useWallActions";
import { wallTiles } from "../viewer/tileAnchor";
import { useBrowseResults } from "./useBrowseResults";
import { useLibraryEvents } from "./useLibraryEvents";
import { useCardRequest, useReferenceRequest } from "./useReferenceRequest";
import { useSearchTree } from "./useSearchTree";
import { useWorkspaceError } from "./useWorkspaceError";
import { useShowUnfinishedTagging } from "./useShowUnfinishedTagging";
import { useSmartFolders } from "./useSmartFolders";
import { SmartFolderDialog } from "../library/SmartFolderDialog";
import { useViewerStep } from "./useViewerStep";
import { WorkspaceInspector } from "./WorkspaceInspector";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import { useWorkspaceInspector } from "./useWorkspaceInspector";
import { wallFloatBar } from "./wallFloatBar";
import { wallRemover } from "../wall/removal";
import { LibraryViewer } from "./LibraryViewer";
import { WorkspaceTopbar } from "./WorkspaceTopbar";
import { ColorEmpty } from "../colors/ColorEmpty";
import { ColorZone } from "../colors/ColorZone";
import { useColorTools, useWorkspaceColors } from "./useWorkspaceColors";
import type { WorkspaceView } from "./useWorkspaceView";
import type { ServedRequests, WorkspaceProps } from "./workspaceProps";

const Sidebar = memo(WorkspaceSidebar);

/** 同一工作区浏览已登记资料库。可写句柄的切换不改变浏览范围（ADR-0008）。 */
export function LibraryWorkspace({
  captureRequest,
  onCaptureRequestHandled,
  onOpenReference,
  referenceRequest,
  cardRequest = null,
  section,
  returnActive,
  onPaneOpen,
  onOpenBrowse,
  libraryControls,
  hidden,
  swapUnder = null,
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
  unfinishedTaggingRequest = 0,
  view,
  served,
}: WorkspaceProps & {
  /** 正在看的范围与查找条件，由 RecoverableWorkspace 拿着。 */
  view: WorkspaceView;
  served: ServedRequests;
}) {
  const { t } = useTranslation(["workspace", "viewer", "colors"]);
  const keepSelectionOnSafeRef = useRef(keepSelectionOnSafe);
  keepSelectionOnSafeRef.current = keepSelectionOnSafe;
  const toast = useToast();
  const [sources, setSources] = useState<WorkspaceCard | null>(null);
  const { workspaceScope, setWorkspaceScope, selectWorkspaceScope } = view;
  const [reloadKey, setReloadKey] = useState(0);
  /** 图片墙上 Ctrl+滚轮缩放中的预览值（#111），滑条跟着走。 */
  const [zoomPreview, setZoomPreview] = useState<number | null>(null);
  const wall = useRef<WallHandle>(null);
  const lastCard = useRef<string | null>(null);
  const removeCards = wallRemover(wall);
  const scope = useMemo<BrowseScope>(
    () =>
      workspaceScope.kind === "library"
        ? workspaceScope.scope
        : { kind: isTrashScope(workspaceScope) ? "trash" : "all" },
    [workspaceScope],
  );
  const choice = useWallChoice(safe);
  const { selected, setSelected } = choice;
  const stacking = useStackSetsSetting(() => setSelected(new Set()));
  const { appBody, setAppBody, bodyWidth, host, attach, viewing, viewCrop, openReference, openCrop, preview } =
    useWallHost(section === "captures", onPaneOpen);
  const locateTile = useMemo(() => wallTiles(() => host), [host]);
  /** 浏览结果撤销这次查看的次数：查看器层据此收掉还在飞回的过渡。 */
  const [revoked, setRevoked] = useState(0);
  const importControl = useRef<ImportControl>(null);
  useImportShortcut(importControl, hidden);
  useClearForCaptureRequest(captureRequest, () => {
    openReference(null);
    setSources(null);
  });
  /**
   * 词表、图片或安全模式变化时递增，刷新候选与详情。条件树由查找镜像按主题刷新。
   */
  const [vocabularyKey, setVocabularyKey] = useState(0);
  const previewing = preview.id !== null;
  const viewerOpen = viewing !== null || previewing;
  const errorHandler = useRef<(error: unknown) => void>(() => {});
  const { status, recheck, invalidate, pager } = useBrowseResults({
    safe,
    onError: (error) => errorHandler.current(error),
    selected,
    viewerOpen,
    closeViewer: () => {
      setRevoked((count) => count + 1);
      openReference(null);
    },
    clearSources: () => setSources(null),
    applySelection: (ids, reason) => {
      if (reason === "prune") choice.prune(ids);
      else setSelected(ids);
    },
    setReloadKey,
    setVocabularyKey,
  });
  const onError = useWorkspaceError(toast, invalidate);
  const blocked = useBlockedLibraries(workspaceScope, status?.libraries, recheck);
  useReferenceRequest(referenceRequest, served.reference, safe, openReference, (libraryId) => {
    setWorkspaceScope({ kind: "library", libraryId, scope: { kind: "all" } });
    invalidate({ kind: "scopeChanged" });
    onOpenBrowse();
  });
  errorHandler.current = onError;
  const safeChanged = useRef(onSafeChanged);
  safeChanged.current = onSafeChanged;

  // 视角变化时同步推进重读序号（#183），让图片墙重读先于其他刷新发出。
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
  useCardRequest(cardRequest, served.card, openReference);
  const vocabulary = useLibraryEvents({ toast, invalidate, safeChanged, keepSelectionOnSafeRef });

  const { search, changeSearch, tree, treeSafe, searching, keep, retrySearch } = useSearchTree({
    state: view.searchState,
    safe,
    status,
    vocabulary,
    onError,
    setReloadKey,
    invalidate,
  });

  // 新条件解析好以前沿用上一面墙，只保留画面，不交付旧选择和张数。
  const pendingSearch = searching && !keep.current;
  const canActOnSelection = useCallback(
    () => !pendingSearch && (wall.current?.canActOnSelection() ?? true),
    [pendingSearch],
  );

  /** 图片墙的视图键：范围、查找条件、颜色或叠放方式变了，图片墙重新挂载，结果从空开始。 */
  const wallViewKey = `${JSON.stringify(workspaceScope)}/${scopeKey(scope)}/${JSON.stringify(tree)}/${stacking.on}/${JSON.stringify(view.colors.filter)}`;
  const results = useWallResults(wallViewKey);
  const [covered, setCovered] = useState(false);
  const { shown: loadedCards } = results;
  const resultCount = pendingSearch ? null : results.count;
  useGuideWorkspace({
    text: searching,
    color: !!view.colors.filter,
    count: blocked || results.error ? null : resultCount,
    selected: viewing !== null || (!pendingSearch && selected.size > 0),
  });
  // 关掉查看器后图还在飞回卡片，墙这时换新会把它截断：等它落好。
  const { mounted: viewerAround } = useLeaving(viewerOpen, "--t-slow");
  const colors = useWorkspaceColors({
    view: view.colors,
    safe,
    workspaceScope,
    conditions: tree,
    pending: pendingSearch,
    hidden,
    busy: viewerAround || selected.size > 1 || choice.projection !== null,
    palettes: results.palettes,
    invalidate,
    glide: () =>
      wall.current?.scheduleReflow({
        delay: 0,
        duration: tokenMs("--t-island"),
        easing: tokenEasing("--ease"),
        expiresIn: 3000,
      }),
    dropSelection: () => {
      if (choice.projection || selected.size > 1) setSelected(new Set());
    },
    onError,
  });
  const [searchFolded, setSearchFolded] = useState(false);
  const { viewingIndex, step, loaded } = useViewerStep({
    viewing,
    setViewing: openReference,
    loadedCards,
    resultCount,
    wall,
  });
  /** 序号在飞回途中留着：顶栏淡出时不跳动。 */
  const viewerPosition = useRef<{ index: number; total: number } | undefined>(undefined);
  if (viewing)
    viewerPosition.current =
      viewingIndex < 0 ? undefined : { index: viewingIndex, total: Math.max(resultCount ?? 0, loaded) };

  const { actionGate, gateWithRevision } = useActionGate(
    canActOnSelection,
    [workspaceScope, search, view.colors.filter, safe, safeModeScope, stacking.on, hidden, section],
    [status?.revision, reloadKey],
  );
  const { selectionIsCurrent, clearCurrentSelection } = useCurrentChoice(choice, actionGate);

  useShowUnfinishedTagging({
    request: unfinishedTaggingRequest,
    served: served.unfinishedTagging,
    onOpenBrowse,
    changeSearch: (next) => {
      changeSearch(next);
      colors.clear();
    },
    setWorkspaceScope,
  });

  // 窄窗口里侧栏与详情面板按余量一起让位，主区不低于 300（#274）。
  const inspectorFloating = inspectorFloats(bodyWidth);
  const inspector = useWorkspaceInspector({
    selected,
    setSelected,
    loadedCards,
    frozen: choice.projection?.summary,
    workspaceScope,
    sources,
    setSources,
    hidden,
    viewing,
    inspectorWidth,
    inspectorShown: inspectorShown && !previewing,
    onInspectorShown,
  });
  const { inspectorOpen, drag, toggleInspector, openSources } = inspector;
  const restoreInspectorFocus = useInspectorFocus(inspector, appBody, host, inspectorFloating, hidden, viewerOpen);

  // 详情面板点文件夹（#519）。
  const folderJump = useFolderJump({
    workspaceScope,
    setWorkspaceScope,
    search,
    changeSearch,
    colors: view.colors.search,
    changeColors: colors.change,
    keep,
    invalidate,
    inspector,
    setSelected,
    setSources,
    openReference,
    section,
    onOpenBrowse,
    bodyWidth,
    onPaneOpen,
    host,
    safe,
    safeModeScope,
    hidden: hidden || !returnActive,
    status,
  });
  const colorTools = useColorTools({
    view: view.colors,
    colors,
    host,
    quiet: hidden || viewerOpen,
    searchColor: folderJump.searchColor,
  });

  const { cancel: cancelJump } = folderJump;
  const narrow = isNarrow(bodyWidth, inspectorOpen ? inspector.panelWidth : 0);
  const enterScope = useCallback(
    (next: WorkspaceScope, select = setWorkspaceScope) => {
      cancelJump();
      // 查看中在左栏换范围：离开查看器，进入新的范围（#179）。
      select(next);
      invalidate({ kind: "scopeChanged" });
      if (narrow) onPaneOpen(false);
    },
    [cancelJump, invalidate, setWorkspaceScope, narrow, onPaneOpen],
  );
  const onScope = useCallback(
    (next: WorkspaceScope) => enterScope(next, selectWorkspaceScope),
    [enterScope, selectWorkspaceScope],
  );
  useWorkspaceHistory(workspaceScope, view.restoringScope, onScope);
  const onEdited = useCallback(() => invalidate({ kind: "contentEdited" }), [invalidate]);
  const { host: previewHost, id: previewId, onChange: changePreview } = preview;
  const capture = useMemo(
    () => ({
      request: captureRequest,
      onRequestHandled: onCaptureRequestHandled,
      onOpenReference,
      preview: { host: previewHost, id: previewId, onChange: changePreview },
    }),
    [captureRequest, onCaptureRequestHandled, onOpenReference, previewHost, previewId, changePreview],
  );
  const smartFolders = useSmartFolders({
    safe,
    search,
    changeSearch,
    workspaceScope,
    enterScope,
    status,
    onOpenBrowse,
    onEdited,
    onError,
  });
  const viewedSmart = smartFolders.topbar?.current;
  const lostScope = viewedSmart?.folder.scopeBase.kind === "unavailable" && <LostScopeEmpty current={viewedSmart} />;

  // 图片墙的右键菜单与卡片快捷键（#102）。
  const containerEmpty = useContainerEmpty(
    workspaceScope,
    safe,
    !blocked && !searching && !view.colors.filter && resultCount === 0,
  );
  const libraryNames = useMemo(
    () =>
      libraryDisplayNames(status?.libraries.filter((entry) => !entry.unavailable).map((entry) => entry.library) ?? []),
    [status?.libraries],
  );
  const pickers = useWallPickers(safe, `${actionGate.view}/${wallViewKey}`, selected, onError);
  const wallExit = useWallExit({ host, wall, lensKey: `${wallViewKey}/${section}`, safe, viewerOpen, hidden });
  const {
    actions: wallActions,
    frozenActions,
    dialogs: wallDialogs,
  } = useWallActions({
    frozen: choice.owner,
    loadedCards,
    libraryName: (id) => libraryNames.get(id) ?? status?.libraries.find((r) => r.library.id === id)?.library.name ?? id,
    safe,
    canActOnSelection,
    selectionIsCurrent,
    onError: toast.error,
    // 从整摞打开查看器（#418）：看它的第 1 页，左右先在这一摞里翻，翻完接着墙上的下一格。
    onOpen: (card) => openReference(viewedPage(card)),
    onCrop: (card) => openCrop(viewedPage(card)),
    onInspect: (card) => openSources(card as WorkspaceCard),
    onChanged: onEdited,
    removeCards,
    onUndo: wallExit.cancelAll,
    onClearSelection: clearCurrentSelection,
    importFrom: (source) => importControl.current?.[source](),
    importClipboard: async () => {
      await importControl.current?.clipboard();
    },
    onNotice: (message) => {
      toast.show({ title: message, tone: "success" });
    },
    selectAll: () => {
      if (!pendingSearch) wall.current?.selectAll();
    },
    setDensity,
  });

  return (
    <FrozenContext value={choice.owner}>
      <WorkspaceActions
        gate={gateWithRevision}
        status={isTrashScope(scope) ? status : null}
        cards={loadedCards}
        removeCards={removeCards}
      >
        <WorkspaceDesk
          frame={{ hidden, "data-swap-under": swapUnder ?? undefined }}
          ref={setAppBody}
          inspector={inspector}
          bodyWidth={bodyWidth}
          inspectorTemporarilyHidden={previewing && inspectorShown}
          onPaneOpen={onPaneOpen}
          foldersHere={section === "browse"}
        >
          <Sidebar
            section={section}
            onPaneOpen={onPaneOpen}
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
            capture={section === "captures" ? capture : undefined}
            onScope={onScope}
            smartFolders={smartFolders.actions}
          />
          <SlidingMain>
            <WorkspaceTopbar
              onPaneOpen={onPaneOpen}
              safe={safe}
              vocabularyKey={vocabularyKey}
              search={search}
              tree={keep.current && treeSafe === safe ? tree : null}
              retrySearch={retrySearch}
              changeSearch={changeSearch}
              showApproxSource={showApproxSource}
              onError={onError}
              resultCount={resultCount}
              importControl={importControl}
              workspaceScope={workspaceScope}
              setWorkspaceScope={setWorkspaceScope}
              hidden={hidden}
              searchHotkey={!hidden && swapUnder !== "leave"}
              onOpenBrowse={onOpenBrowse}
              inspectorOpen={inspectorOpen}
              toggleInspector={previewing ? undefined : toggleInspector}
              smartFolders={smartFolders.topbar}
              colors={view.colors.search}
              changeColors={colors.change}
              colorsOpen={view.colors.open}
              colorsHeld={colors.held}
              colorsRefused={colors.refused}
              onColorsOpen={colors.setOpen}
              onFolded={setSearchFolded}
            />
            {isTrashScope(scope) && <TrashBarSlot />}
            <ColorZone
              view={view.colors}
              colors={colors}
              folded={searchFolded}
              count={resultCount === null ? "…" : t("resultCount", { count: resultCount })}
            />
            <div
              className="wall-host"
              ref={attach}
              tabIndex={-1}
              onFocusCapture={(e) => {
                if (e.target.dataset.wallItem) lastCard.current = e.target.dataset.wallItem;
              }}
              {...colorTools.pick.props}
            >
              <HeldWall
                onHoldingChange={setCovered}
                viewKey={wallViewKey}
                ready={results.total !== null || results.error !== null}
                resetKey={`${safe}/${section}/${hidden}`}
              />
              {!view.restoringScope && (
                <WorkspaceWall
                  ref={wall}
                  covered={covered || pendingSearch}
                  hidden={hidden || swapUnder === "leave"}
                  density={density}
                  onDensityPreview={setZoomPreview}
                  onDensityCommit={(value) => {
                    setZoomPreview(null);
                    setDensity(value);
                  }}
                  onError={onError}
                  key={wallViewKey}
                  stackSets={stacking.on}
                  workspaceScope={workspaceScope}
                  onInspectSources={openSources}
                  results={results}
                  browsePager={pager}
                  scope={scope}
                  conditions={tree}
                  colors={view.colors.filter}
                  paletteVersion={view.colors.version}
                  reloadKey={reloadKey}
                  safeMode={safe}
                  holdReflow={drag.resizing}
                  selected={selected}
                  frozenSelection={choice.owner}
                  onSelectAllStart={() => {
                    setSources(null);
                    choice.begin();
                  }}
                  reveal={folderJump.reveal}
                  onRevealed={folderJump.revealed}
                  onSelectionChange={(next) => {
                    folderJump.cancel();
                    // 来源按钮打开的整理只对那一张：画师改了选择，面板跟着选择走。
                    setSelected(next);
                    setSources(null);
                  }}
                  onOpenImage={openReference}
                  viewerOpen={previewing ? "external" : viewerOpen}
                  menu={(target) => (
                    <WallMenu
                      target={target}
                      scope={scope}
                      density={density}
                      actions={target.kind === "cards" && target.count !== undefined ? frozenActions : wallActions}
                      inspectorOpen={inspectorOpen}
                      onToggleInspector={toggleInspector}
                      stackSets={stacking.menu}
                      onPickGroup={pickers.onPickGroup}
                      onPickFolder={pickers.onPickFolder}
                    />
                  )}
                  onCardCommand={(command, cards, point) => {
                    const frozen = choice.projection?.members.has(cards[0]?.id);
                    const actions = frozen ? frozenActions : wallActions;
                    if (command === "pin") actions.pin(cards, point);
                    else if (command === "crop") wallActions.crop(cards[0]);
                    else if (command === "copy") {
                      if ((frozen ? choice.projection?.summary.count : cards.length) === 1) actions.copy(cards[0]);
                      else toast.show({ title: t("copyOneOnly") });
                    } else actions.edit(cards, [{ kind: "delete" }], true);
                  }}
                  onPaste={wallActions.importClipboard}
                  onRemoving={wallExit.onRemoving}
                  onPutBack={wallExit.cancel}
                  emptyOverride={
                    blocked ??
                    containerEmpty ??
                    (lostScope ||
                      (view.colors.filter && <ColorEmpty search={view.colors.search} onChange={colors.change} />))
                  }
                  emptyAction={(empty) => (
                    <WallEmptyAction
                      searching={empty}
                      scope={scope}
                      smartFolder={workspaceScope.kind === "smartFolder"}
                      importControl={importControl}
                      onClearConditions={() => changeSearch((prev) => ({ ...prev, conditions: [] }))}
                    />
                  )}
                />
              )}
              {pickers.view}
              <div className="wall-exit-layer" ref={wallExit.layerRef} aria-hidden="true" inert />
              <WallFloats
                inspectorElement={inspectorFloating ? inspector.inspectorElement : null}
                tagging={(collapsed, roomy) => <TaggingActivity slot="wall" collapsed={collapsed} roomy={roomy} />}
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
                  inspector,
                  pinTarget: { loadedCards, selected, lastCard, wall, inGroups: section === "groups" },
                  hidden: hidden || pendingSearch,
                  viewerOpen,
                  scope,
                  selectionIsCurrent,
                  onClear: clearCurrentSelection,
                  reloadKey,
                  onError,
                  safe,
                  wallActions: choice.projection ? frozenActions : wallActions,
                  removeCards,
                  onUndo: wallExit.cancelAll,
                })}
              />
              <DropGuide
                covered={viewerOpen}
                cellWidth={() => wall.current?.cellWidth() ?? null}
                scrollTop={() => wall.current?.scroller()?.scrollTop ?? 0}
              />
              <LibraryViewer
                viewing={viewing}
                setViewing={openReference}
                locate={locateTile}
                safe={safe}
                instant={hidden || !!captureRequest || previewing}
                revoked={revoked}
                reloadKey={reloadKey}
                viewerPosition={viewerPosition}
                step={step}
                viewCrop={viewCrop}
                inspectorOpen={inspectorOpen}
                toggleInspector={toggleInspector}
                scope={scope}
                wallActions={wallActions}
                colorFind={colorTools.find}
              />
              {colorTools.pick.lens}
            </div>
          </SlidingMain>
          <WorkspaceInspector
            viewKey={actionGate.view}
            viewerId={viewing?.id}
            locate={locateTile}
            hidden={hidden}
            folderJump={folderJump.context}
            tagSearch={folderJump.searchTag}
            colorFind={colorTools.find}
            wallActions={wallActions}
            onPickGroup={pickers.onPickGroup}
            idle={{
              scope: workspaceScope,
              searching: search.conditions.length > 0 || view.colors.filter !== undefined,
              count: resultCount,
              onTag: (id) => {
                const conditions = [{ any: [{ kind: "tag" as const, id, dismissed: [] }], negate: false }];
                changeSearch((prev) => ({ ...prev, conditions }));
                colors.clear();
                enterScope({ kind: "all" });
              },
              onOpen: wallActions.open,
            }}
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
            onRestoreFocus={restoreInspectorFocus}
          />
        </WorkspaceDesk>
        {wallDialogs}
        {smartFolders.dialog && (
          <SmartFolderDialog
            {...smartFolders.dialog}
            key={smartFolders.dialog.session}
            safe={safe}
            generation={vocabularyKey}
            showSource={showApproxSource}
            onError={onError}
          />
        )}
      </WorkspaceActions>
    </FrozenContext>
  );
}
