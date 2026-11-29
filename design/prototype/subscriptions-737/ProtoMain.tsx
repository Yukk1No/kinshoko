import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { PanelRight, X } from "lucide-react";
import type { Artist } from "../../../src/bindings/Artist";
import type { RankingPeriod } from "../../../src/bindings/RankingPeriod";
import type { Subscription } from "../../../src/bindings/Subscription";
import type { SubscriptionStatus } from "../../../src/bindings/SubscriptionStatus";
import { SaveDestinationDialog } from "../../../src/library/SaveDestination";
import { AccountFloat } from "../../../src/pixiv/AccountFloat";
import { type DensityControl, PixivDensityContext } from "../../../src/pixiv/density";
import { ArtistResults, type SearchKind } from "../../../src/pixiv/Search";
import { FeedbackContext, useFeedback } from "../../../src/pixiv/useFeedback";
import { SubscriptionsContext, useSubscriptions } from "../../../src/pixiv/useSubscriptions";
import { INSPECTOR_WIDTH, useInspectorWidth } from "../../../src/shell/InspectorResizer";
import { usePanelSlide } from "../../../src/shell/usePanelSlide";
import { ArtistSettingsDialog } from "../../../src/subscriptions/ArtistDialog";
import { PageFrame, PageSurface } from "../../../src/ui/PageFrame";
import { Tip } from "../../../src/ui/Tip";
import { useToast } from "../../../src/ui/Toast";
import { WinCtrls } from "../../../src/ui/WinCtrls";
import { type BrowserCard, Wall, type WallHandle } from "../../../src/wall/Wall";
import { TARGET } from "../../../src/wall/wallShared";
import { workPageId } from "./artwork";
import { ArtistDirectory } from "./ArtistDirectory";
import { ArtistHeroCard } from "./ArtistHeroCard";
import { PROTO_WALL_SCOPE_PREFIX } from "./backend";
import { BatchProgressCard } from "./BatchProgressCard";
import { CardCorners } from "./CardCorners";
import { CompassDock, type CrowdedMode } from "./CompassDock";
import { DetailPanel } from "./DetailPanel";
import { protoStore } from "./store";
import type { ProtoPlace } from "./types";
import { ViewerAdapter } from "./ViewerAdapter";
import { ProtoWallProvider, type ProtoWallBridgeValue } from "./wallBridge";
import { WallContextMenuContent } from "./WorkMenus";
import { deriveSelectionModel, resolveSelectionTargets } from "./workState";

export function SubscriptionsMain({
  status,
  onStatus,
  safe,
  onOpenSettings,
  density = null,
  leaving = false,
}: {
  status: SubscriptionStatus;
  onStatus: (status: SubscriptionStatus) => void;
  safe: boolean;
  onOpenSettings: () => void;
  density?: DensityControl | null;
  leaving?: boolean;
}) {
  const toast = useToast();
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const subs = useSubscriptions(safe, `${status.checking}:${status.newCount}`);
  const feedback = useFeedback(subs);

  const [place, setPlace] = useState<ProtoPlace>("following");
  const [period, setPeriod] = useState<RankingPeriod>("day");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [onlyUncollected, setOnlyUncollected] = useState(false);
  const [artist, setArtist] = useState<Artist | null>(null);
  const [artistKind, setArtistKind] = useState<"illust" | "manga">("illust");
  const [artistSettings, setArtistSettings] = useState<Subscription | null>(null);

  const [searching, setSearching] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [searchKind, setSearchKind] = useState<SearchKind>("works");
  const [submittedSearch, setSubmittedSearch] = useState<{ word: string; kind: SearchKind } | null>(null);
  const [dockCrowded, setDockCrowded] = useState<CrowdedMode>(false);

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const savedInspectorWidth = useInspectorWidth(INSPECTOR_WIDTH.initial);
  const [committedWidth, setCommittedWidth] = useState(savedInspectorWidth);
  const [draggedWidth, setDraggedWidth] = useState<number | null>(null);
  const [panelEl, setPanelEl] = useState<HTMLElement | null>(null);
  const [localRefresh, setLocalRefresh] = useState(0);

  const [viewing, setViewing] = useState<BrowserCard | null>(null);
  const [homeCards, setHomeCards] = useState<BrowserCard[]>([]);
  const [subCards, setSubCards] = useState<BrowserCard[]>([]);
  const wallStageRef = useRef<HTMLDivElement>(null);
  const [wallStageEl, setWallStageEl] = useState<HTMLDivElement | null>(null);
  const handleWallStageRef = useCallback((node: HTMLDivElement | null) => {
    wallStageRef.current = node;
    setWallStageEl(node);
  }, []);
  const homeWallRef = useRef<WallHandle>(null);
  const activeWallRef = useRef<WallHandle>(null);
  const closeTrayRef = useRef<((keep?: string) => void) | null>(null);

  const effectiveWidth = draggedWidth ?? committedWidth;
  useEffect(() => {
    document.documentElement.style.setProperty("--inspector-width", `${effectiveWidth}px`);
  }, [effectiveWidth]);

  const panelSlide = usePanelSlide([
    { element: panelEl, finalWidth: inspectorOpen ? effectiveWidth : 0 },
  ]);

  useEffect(() => {
    protoStore.registerToast(toast);
    return () => protoStore.registerToast(null);
  }, [toast]);

  const openArtistPage = useCallback((nextArtist: Artist) => {
    setSearching(false);
    setSearchText("");
    setSubmittedSearch(null);
    setArtist(nextArtist);
    setArtistKind("illust");
    setPlace("artists");
    protoStore.setSelectedIds(new Set());
    protoStore.setOpenTrayWorkId(null);
  }, []);

  useEffect(() => {
    protoStore.registerNavigation({
      openArtist: openArtistPage,
      openLibraryWork: () => setViewing(null),
      selectWorks: (workIds) => {
        protoStore.setSelectedIds(new Set(workIds.map((id) => workPageId(id, 0))));
      },
    });
  }, [openArtistPage]);

  // 键盘 I 开关详情面板（查看器开启时由 Viewer 自己接管快捷键，避免双重翻转）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewing) return;
      if (e.key.toLowerCase() !== "i" || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      setInspectorOpen((o) => !o);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewing]);

  const activePlaceKey = useMemo(() => {
    if (submittedSearch && submittedSearch.kind === "works") {
      return `search:${encodeURIComponent(submittedSearch.word)}`;
    }
    if (place === "recommended") return "recommended";
    if (place === "ranking") return `ranking:${period}`;
    if (place === "bookmarks") return `bookmarks:${visibility}:${onlyUncollected ? "1" : "0"}`;
    if (place === "artists" && artist) return `artist:${artist.userId}:${artistKind}`;
    return null;
  }, [submittedSearch, place, period, visibility, onlyUncollected, artist, artistKind]);

  const showHome = !submittedSearch && place === "following";
  const currentCards = showHome ? homeCards : subCards;

  const resolvedTargets = useMemo(
    () => resolveSelectionTargets(snap.selectedIds, snap.works, snap.openTrayWorkId, currentCards),
    [snap.selectedIds, snap.works, snap.openTrayWorkId, currentCards],
  );
  const derivedSelection = useMemo(
    () => deriveSelectionModel(resolvedTargets, snap.works, snap.libraries),
    [resolvedTargets, snap.works, snap.libraries],
  );

  const artistScopeId =
    !submittedSearch && place === "artists" && artist
      ? `${PROTO_WALL_SCOPE_PREFIX}artist:${artist.userId}:${artistKind}`
      : null;

  const wallBridge = useMemo<ProtoWallBridgeValue>(
    () => ({
      onOpenSetChange: (openSet) => protoStore.setOpenTrayWorkId(openSet),
      registerCloseTray: (fn) => {
        closeTrayRef.current = fn;
      },
      beforeOpenTray: (card, proceed) => {
        const workId = card.set?.key ?? card.id;
        void protoStore.ensurePageDimensionsMeasured(workId).then(proceed);
      },
      renderWallHeader: (workspaceLibraryId) => {
        if (!artistScopeId || !artist || workspaceLibraryId !== artistScopeId) return null;
        return (
          <ArtistHeroCard
            artist={artist}
            kind={artistKind}
            onKind={setArtistKind}
            onBack={() => setArtist(null)}
            onOpenSettings={(sub) => setArtistSettings(sub)}
          />
        );
      },
      renderCardOverlay: ({ cardId, box, corner, trayPage }) => (
        <CardCorners cardId={cardId} box={box} corner={corner} trayPage={trayPage} />
      ),
    }),
    [artistScopeId, artist, artistKind],
  );

  const openViewerForWork = useCallback(
    (workId: string, pageIndex: number) => {
      const targetId = workPageId(workId, pageIndex);
      const hit = currentCards.find((c) => c.id === targetId || (pageIndex === 0 && c.set?.key === workId));
      if (hit) {
        setViewing(hit);
        return;
      }
      const w = snap.works.get(workId);
      const p = w?.pages[pageIndex] ?? w?.pages[0];
      if (!w || !p) return;
      const scopeLib = `${PROTO_WALL_SCOPE_PREFIX}${activePlaceKey ?? "following"}`;
      setViewing({
        id: targetId,
        width: p.width,
        height: p.height,
        adult: w.explicit,
        libraryId: scopeLib,
        imageId: targetId,
        sources: [],
      });
    },
    [currentCards, snap.works, activePlaceKey],
  );

  const openTrayForWork = useCallback((workId: string) => {
    void protoStore.ensurePageDimensionsMeasured(workId).then(() => {
      const el = wallStageRef.current?.querySelector<HTMLElement>(`.card-count[data-card="${workPageId(workId, 0)}"]`);
      el?.click();
    });
  }, []);

  const switchPlace = useCallback((next: ProtoPlace) => {
    setPlace(next);
    setSubmittedSearch(null);
    setSearching(false);
    setSearchText("");
    if (next !== "artists") setArtist(null);
    protoStore.setSelectedIds(new Set());
    protoStore.setOpenTrayWorkId(null);
  }, []);

  const submitSearch = useCallback(() => {
    const word = searchText.trim();
    if (!word) return;
    setSubmittedSearch({ word, kind: searchKind });
    setSearching(false);
    protoStore.setSelectedIds(new Set());
    protoStore.setOpenTrayWorkId(null);
  }, [searchText, searchKind]);

  const closeSearch = useCallback(() => {
    setSearching(false);
    setSearchText("");
    setSubmittedSearch(null);
  }, []);

  const renderWall = (scopeId: string, ref: React.RefObject<WallHandle | null>, onCards: (cards: BrowserCard[]) => void) => (
    <Wall
      ref={ref}
      workspaceScope={{ kind: "library", libraryId: `${PROTO_WALL_SCOPE_PREFIX}${scopeId}`, scope: { kind: "all" } }}
      scope={{ kind: "all" }}
      density={density?.value ?? TARGET}
      onDensityCommit={density?.onCommit}
      reloadKey={snap.wallRevision + localRefresh}
      safeMode={safe}
      holdReflow={draggedWidth !== null || !!snap.measuringTrayWorkId}
      settle={panelSlide}
      selected={snap.selectedIds}
      onSelectionChange={(next) => protoStore.setSelectedIds(next)}
      onCardsChange={onCards}
      onOpenImage={(card) => setViewing(card)}
      viewerOpen={viewing !== null}
      stackSets
      menu={(target) => (
        <WallContextMenuContent
          target={target}
          onOpenCard={(card) => setViewing(card)}
          onSelectAll={() => ref.current?.selectAll()}
          onRefresh={() => setLocalRefresh((v) => v + 1)}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => setInspectorOpen((o) => !o)}
        />
      )}
    />
  );

  return (
    <SubscriptionsContext value={subs}>
      <FeedbackContext value={feedback}>
        <PixivDensityContext value={density?.value ?? null}>
          <ProtoWallProvider value={wallBridge}>
            <main className="app-main pw-main" aria-label="订阅">
              <PageFrame className="pw-page">
                <div
                  className="p737-stage"
                  ref={handleWallStageRef}
                  data-dock-crowded={dockCrowded || undefined}
                >
                  {viewing === null && (
                    <>
                      <div className="p737-top-scrim" aria-hidden="true" />
                      <div className="p737-top-chrome">
                        <div className="p737-top-start">
                          {submittedSearch && (
                            <div className="p737-search-status" role="region" aria-label="当前搜索结果">
                              <span className="p737-search-status-badge">
                                {submittedSearch.kind === "artists" ? "画师" : "作品"}
                              </span>
                              <button
                                type="button"
                                className="p737-search-status-word"
                                onClick={() => setSearching(true)}
                              >
                                {submittedSearch.word}
                              </button>
                              <button
                                type="button"
                                className="k-icon-btn is-sm"
                                aria-label="退出搜索结果"
                                onClick={closeSearch}
                              >
                                <X size={13} aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="p737-drag-strip" data-tauri-drag-region />

                        <div className="p737-top-end">
                          <Tip label={inspectorOpen ? "隐藏详情 (I)" : "显示详情 (I)"}>
                            <button
                              type="button"
                              className="k-icon-btn is-sm"
                              aria-label={inspectorOpen ? "隐藏详情" : "显示详情"}
                              aria-pressed={inspectorOpen}
                              onClick={() => setInspectorOpen((o) => !o)}
                            >
                              <PanelRight size={16} aria-hidden="true" />
                            </button>
                          </Tip>
                          {!inspectorOpen && <WinCtrls />}
                        </div>
                      </div>
                    </>
                  )}

                  <PageSurface
                    className="pw-view"
                    data-away={showHome ? undefined : ""}
                    aria-hidden={!showHome || undefined}
                    inert={!showHome}
                  >
                    <div className="pw-frame">{renderWall("following", homeWallRef, setHomeCards)}</div>
                  </PageSurface>

                  {submittedSearch && (
                    <PageSurface className="pw-view">
                      {submittedSearch.kind === "artists" ? (
                        <ArtistResults key={submittedSearch.word} word={submittedSearch.word} onArtist={openArtistPage} />
                      ) : (
                        <div className="pw-frame">
                          {renderWall(`search:${encodeURIComponent(submittedSearch.word)}`, activeWallRef, setSubCards)}
                        </div>
                      )}
                    </PageSurface>
                  )}

                  {!submittedSearch && place === "ranking" && (
                    <PageSurface className="pw-view">
                      <div className="pw-frame" key={`ranking:${period}`}>
                        {renderWall(`ranking:${period}`, activeWallRef, setSubCards)}
                      </div>
                    </PageSurface>
                  )}

                  {!submittedSearch && place === "recommended" && (
                    <PageSurface className="pw-view">
                      <div className="pw-frame" key="recommended">
                        {renderWall("recommended", activeWallRef, setSubCards)}
                      </div>
                    </PageSurface>
                  )}

                  {!submittedSearch && place === "bookmarks" && (
                    <PageSurface className="pw-view">
                      <div className="pw-frame" key={`bookmarks:${visibility}:${onlyUncollected ? 1 : 0}`}>
                        {renderWall(`bookmarks:${visibility}:${onlyUncollected ? "1" : "0"}`, activeWallRef, setSubCards)}
                      </div>
                    </PageSurface>
                  )}

                  {!submittedSearch && place === "artists" && (
                    <PageSurface className="pw-view">
                      {artist ? (
                        <div className="pw-frame" key={`artist:${artist.userId}:${artistKind}`}>
                          {renderWall(`artist:${artist.userId}:${artistKind}`, activeWallRef, setSubCards)}
                        </div>
                      ) : (
                        <ArtistDirectory
                          safe={safe}
                          filter={searchText}
                          onSelectArtist={openArtistPage}
                          onClearFilter={closeSearch}
                          onOpenSettings={(sub) => setArtistSettings(sub)}
                        />
                      )}
                    </PageSurface>
                  )}

                  {viewing === null && (
                    <>
                      <CompassDock
                        place={place}
                        onPlace={switchPlace}
                        period={period}
                        onPeriod={setPeriod}
                        visibility={visibility}
                        onVisibility={setVisibility}
                        onlyUncollected={onlyUncollected}
                        onOnlyUncollected={setOnlyUncollected}
                        artist={artist}
                        artistKind={artistKind}
                        onArtistKind={setArtistKind}
                        onSelectArtist={openArtistPage}
                        onBackToArtists={() => setArtist(null)}
                        safe={safe}
                        searching={searching}
                        searchText={searchText}
                        searchKind={searchKind}
                        onOpenSearch={() => setSearching(true)}
                        onSearchText={setSearchText}
                        onSearchKind={setSearchKind}
                        onSubmitSearch={submitSearch}
                        onCloseSearch={closeSearch}
                        selection={derivedSelection}
                        onClearSelection={() => protoStore.setSelectedIds(new Set())}
                        wallEl={wallStageEl}
                        onCrowdedChange={setDockCrowded}
                      />
                      <AccountFloat
                        status={status}
                        onStatus={onStatus}
                        density={density}
                        onOpenSettings={onOpenSettings}
                        subscriptions={subs}
                        leaving={leaving}
                      />
                    </>
                  )}

                  <ViewerAdapter
                    wallHost={wallStageRef}
                    viewing={viewing}
                    setViewing={setViewing}
                    sequence={currentCards}
                    safe={safe}
                    inspectorOpen={inspectorOpen}
                    onToggleInspector={() => setInspectorOpen((o) => !o)}
                    onExitWork={(workId) => {
                      if (snap.openTrayWorkId && snap.openTrayWorkId !== workId) {
                        closeTrayRef.current?.();
                        protoStore.setOpenTrayWorkId(null);
                      }
                    }}
                  />
                </div>
              </PageFrame>
            </main>

            <DetailPanel
              open={inspectorOpen}
              width={committedWidth}
              draggedWidth={draggedWidth}
              onResize={(w, done) => {
                if (!done) setDraggedWidth(w);
                else {
                  setDraggedWidth(null);
                  setCommittedWidth(w);
                }
              }}
              onClose={() => setInspectorOpen(false)}
              selection={derivedSelection}
              panelRef={setPanelEl}
              onOpenViewer={openViewerForWork}
              onOpenTray={openTrayForWork}
            />

            <BatchProgressCard />

            {snap.pendingDestinationPrompt && (
              <SaveDestinationDialog
                key={snap.pendingDestinationPrompt.id}
                title={snap.pendingDestinationPrompt.title}
                summary={snap.pendingDestinationPrompt.summary}
                initial={snap.pendingDestinationPrompt.initial}
                onConfirm={async (dest) => {
                  snap.pendingDestinationPrompt?.resolve(dest);
                }}
                onClose={() => snap.pendingDestinationPrompt?.resolve(null)}
              />
            )}

            {artistSettings && (
              <ArtistSettingsDialog
                subscription={artistSettings}
                status={status}
                onClose={() => setArtistSettings(null)}
                onSaved={() => setArtistSettings(null)}
              />
            )}
          </ProtoWallProvider>
        </PixivDensityContext>
      </FeedbackContext>
    </SubscriptionsContext>
  );
}
