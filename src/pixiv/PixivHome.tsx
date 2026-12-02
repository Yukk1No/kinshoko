import { type ReactNode, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { errorText } from "../ipc";
import { subscriptionFindArtist } from "../ipc/subscriptions";
import { subscriptionWork } from "../ipc/pixivBrowse";
import { useTranslation } from "react-i18next";
import type { Feed } from "../bindings/Feed";
import type { PixivWork } from "../bindings/PixivWork";
import type { RankingPeriod } from "../bindings/RankingPeriod";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { ArtistSettingsDialog } from "../subscriptions/ArtistDialog";
import { useSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import { CreateLibraryDialog } from "../library/CreateLibrary";
import { PageFrame, PageSurface } from "../ui/PageFrame";
import { useToast } from "../ui/Toast";
import { WinCtrls } from "../ui/WinCtrls";
import { PanelRight, X } from "kubai-icons-react/line";
import { type ArtistHead, ArtistsView } from "./ArtistsView";
import {
  type InspectorControl,
  PixivInspectorProvider,
  usePixivInspectorContext,
  WallActiveContext,
} from "./PixivInspector";
import { PixivSelectionProvider, usePixivSelectionContext } from "./selectionReporting";
import { FeedView } from "./FeedView";
import { useCollect, type Collecting } from "./useCollect";
import { FeedbackContext, useFeedback } from "./useFeedback";
import { SubscriptionsContext, type Subscriptions, useSubscriptions } from "./useSubscriptions";
import { ArtistResults } from "./Search";
import { CollectPrompts } from "./WallView";
import { CompassDock } from "./compass/CompassDock";
import { trayArtists } from "./compass/ArtistQuickTray";
import type { CompassPlace, SearchKind, SearchQuery } from "./compass/types";
import type { ArtistWorkKind } from "./ArtistHeroCard";
import type { ArtistIndexCard } from "./artistIndexShared";
import { useArtistSummaries } from "./useArtistSummaries";
import { PixivViewer } from "./PixivViewer";
import { PixivNoticeAnchor } from "./PixivNoticeAnchor";

/** 新作是关注的人的新作，推荐是 pixiv 的推荐：各是一面墙，往下滚一直读到 pixiv 给的最后一页。 */
const FEEDS: Record<"following" | "recommended", Feed> = {
  following: { kind: "following" },
  recommended: { kind: "recommended" },
};
const HOMES = ["following", "recommended"] as const;

export type Place = CompassPlace;
type Home = "following" | "recommended";
type Visibility = "public" | "private";

const isHome = (place: Place): place is Home => place === "following" || place === "recommended";

/**
 * 订阅页的主区（#959）：零顶栏画布。顶部只有透明拖窗带、提交后的搜索结果胶囊与右上毛玻璃浮标；
 * 五个去处、榜单与收藏夹的开关、画师速切与全站搜索都在底部罗盘 Dock；多选时 Dock 接管批量动作。
 * 新作与推荐两面墙离开再回来时还停在原处，不重读。
 */
type SharedHome = {
  safe: boolean;
  status: SubscriptionStatus | null;
  subs: Subscriptions;
  /** 详情面板的开合与宽度（与图片页共用）；不给时只记在这一页。 */
  inspector?: InspectorControl;
  /** 把页面主区与详情面板并排放进窗口（见 `PixivInspectorProvider`）。 */
  frame?: (page: ReactNode, panel: ReactNode) => ReactNode;
  /** 页面正在淡出：页面级通知锚点立刻交还图片页。 */
  leaving?: boolean;
};

/** 生产里由 `SubscriptionsMain` 注入共享名单；独立渲染仍可只给 `safe`，这时按原样自己读。 */
export function PixivHome(props: { safe: boolean } | SharedHome) {
  return "subs" in props ? <PixivHomeView {...props} /> : <StandalonePixivHome safe={props.safe} />;
}

function StandalonePixivHome({ safe }: { safe: boolean }) {
  const [status] = useSubscriptionStatus();
  const subs = useSubscriptions(safe, status ? `${status.checking}:${status.newCount}` : null);
  return <PixivHomeView safe={safe} status={status} subs={subs} />;
}

function PixivHomeView({ safe, status, subs, inspector, frame, leaving }: SharedHome) {
  const feedback = useFeedback(subs);
  const collecting = useCollect(feedback);
  return (
    <SubscriptionsContext value={subs}>
      <FeedbackContext value={feedback}>
        <PixivInspectorProvider control={inspector} collecting={collecting} frame={frame}>
          <PixivSelectionProvider>
            <HomeCanvas safe={safe} status={status} subs={subs} collecting={collecting} leaving={leaving} />
          </PixivSelectionProvider>
        </PixivInspectorProvider>
      </FeedbackContext>
    </SubscriptionsContext>
  );
}

function HomeCanvas({
  safe,
  status,
  subs,
  collecting,
  leaving = false,
}: {
  safe: boolean;
  status: SubscriptionStatus | null;
  subs: Subscriptions;
  collecting: Collecting;
  leaving?: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  const toast = useToast();
  const [place, setPlace] = useState<Place>("following");
  const [period, setPeriod] = useState<RankingPeriod>("day");
  const [visibility, setVisibility] = useState<Visibility>("public");
  /** 我的收藏的“仅看未收”（#955）：换公开 / 非公开时开关不变，墙与预算重新来。 */
  const [onlyUncollected, setOnlyUncollected] = useState(false);
  const [artist, setArtist] = useState<ArtistHead | null>(null);
  /** 画师卷首名片与罗盘胶囊共用的作品类型（#957 / #959）：同一状态源。 */
  const [artistKind, setArtistKind] = useState<ArtistWorkKind>("illust");
  /** 画师名录自己的轻量筛选（Q13 A），与全站搜索分开。 */
  const [directoryFilter, setDirectoryFilter] = useState("");
  /** 去过的新作、推荐：第一次去时才挂上，之后一直挂着。 */
  const [visited, setVisited] = useState<ReadonlySet<Home>>(() => new Set(["following"]));
  /** 画师页 ⋯ 里打开的“收取范围”。 */
  const [settings, setSettings] = useState<Subscription | null>(null);
  const [searching, setSearching] = useState(false);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<SearchKind>("works");
  /** 按回车后的全站查找；为空时墙是当前去处。结果胶囊留到亲手关掉。 */
  const [results, setResults] = useState<{ word: string; kind: SearchKind } | null>(null);
  /** 搜索框认出的作品直接开在查看器里。 */
  const [directWork, setDirectWork] = useState<{ work: PixivWork; page: number } | null>(null);
  /** 罗盘胶囊里“新建图库”要把建好的库交给哪条自动收图订阅。 */
  const [libraryTarget, setLibraryTarget] = useState<string | null>(null);
  const [compass, setCompass] = useState<HTMLDivElement | null>(null);
  const selection = usePixivSelectionContext()?.selection ?? null;
  const inspector = usePixivInspectorContext();
  const viewerOpen = inspector?.viewerOpen ?? false;
  const directHidden = directWork !== null && safe && directWork.work.explicit;
  useLayoutEffect(() => {
    if (directHidden) setDirectWork(null);
  }, [directHidden]);

  /** 每次收起搜索或再按一次回车加一：之前发出的“按 ID 找画师 / 作品”回来也不再用。 */
  const lookup = useRef(0);
  const closeEditor = useCallback(() => {
    lookup.current += 1;
    setSearching(false);
  }, []);
  const clearResults = useCallback(() => {
    lookup.current += 1;
    setSearching(false);
    setText("");
    setResults(null);
  }, []);

  const openArtist = useCallback((a: ArtistHead) => {
    setArtist(a);
    setArtistKind("illust");
    setPlace("artists");
  }, []);
  const viewArtist = useCallback(
    (a: ArtistHead) => {
      clearResults();
      openArtist(a);
    },
    [clearResults, openArtist],
  );
  const viewArtistFromDirect = useCallback(
    (a: ArtistHead) => {
      setDirectWork(null);
      viewArtist(a);
    },
    [viewArtist],
  );

  const submit = (query: SearchQuery) => {
    const ask = ++lookup.current;
    if (query.kind === "artist") {
      subscriptionFindArtist(query.id).then(
        (found) => {
          if (ask !== lookup.current) return;
          clearResults();
          openArtist(found);
        },
        (error: unknown) => {
          if (ask === lookup.current) toast.error(t("browse.findArtistFailed", { error: errorText(error) }));
        },
      );
      return;
    }
    if (query.kind === "work") {
      subscriptionWork(query.id).then(
        (found) => {
          if (ask !== lookup.current) return;
          if (!found || (safe && found.explicit)) {
            toast.error(t("browse.findWorkFailed", { error: t("browse.workNotFound") }));
            return;
          }
          setResults(null);
          setSearching(false);
          setDirectWork({ work: found, page: 0 });
        },
        (error: unknown) => {
          if (ask === lookup.current) toast.error(t("browse.findWorkFailed", { error: errorText(error) }));
        },
      );
      return;
    }
    if ("word" in query) {
      setResults({ word: query.word, kind: query.kind });
      setSearching(false);
    }
  };

  const go = (next: Place) => {
    clearResults();
    setPlace(next);
    if (isHome(next) && !visited.has(next)) setVisited(new Set(visited).add(next));
  };
  /** 画师眼下看着的新作或推荐；在别的去处或搜索结果上时为空。 */
  const home = isHome(place) && !results ? place : null;

  const artistCards = useMemo<ArtistIndexCard[]>(() => {
    if (!subs.list) return [];
    const card = (s: Subscription, gone: boolean): ArtistIndexCard | null =>
      s.target.kind === "pixivArtist"
        ? {
            artist: { userId: s.target.userId, name: s.name },
            subscription: s,
            preview: subs.previews.get(s.id),
            gone,
          }
        : null;
    return [...subs.list.map((s) => card(s, false)), ...subs.gone.map((s) => card(s, true))].filter(
      (c): c is ArtistIndexCard => c !== null,
    );
  }, [subs.list, subs.gone, subs.previews]);
  const artistIds = useMemo(
    () => (subs.list ? artistCards.filter((c) => !c.gone).map((c) => c.artist.userId) : null),
    [subs.list, artistCards],
  );
  const summaries = useArtistSummaries(artistIds);
  const tray = useMemo(() => trayArtists(artistCards, summaries.value ?? []), [artistCards, summaries.value]);

  const subscriptionById = useCallback(
    (id: string) => subs.list?.find((subscription) => subscription.id === id),
    [subs.list],
  );
  const pickLibrary = useCallback(
    (subscriptionId: string, libraryId: string) => {
      const subscription = subscriptionById(subscriptionId);
      if (subscription) void subs.setLibrary([subscription], libraryId);
    },
    [subs, subscriptionById],
  );
  const createLibraryFor = useCallback(
    (subscriptionId: string) => {
      setLibraryTarget(subscriptionId);
      subs.openLibraryCreate();
    },
    [subs],
  );
  const autoFor = (subscription: Subscription | undefined, fallbackKey: string) => ({
    subscriptionId: subscription?.id ?? null,
    libraryId: subscription?.libraryId ?? null,
    busy: !subs.ready || subs.pending(subscription?.id ?? fallbackKey),
  });
  const rankingSubscription = subs.ranking(period);
  const bookmarksSubscription = subs.bookmarks();

  return (
    <PageFrame className="pw-page">
      {/* 零顶栏画布：透明拖窗带在上，柔和防撞 scrim 只挡视觉不挡指针。 */}
      <div className="pw-dragband" data-tauri-drag-region />
      <div className="pw-topscrim" aria-hidden="true" />
      {results && (
        <div className="pw-result-capsule" role="group" aria-label={t("browse.searchResult", { word: results.word })}>
          <button type="button" className="pw-result-word" onClick={() => setSearching(true)}>
            {t("browse.searchResult", { word: results.word })}
          </button>
          <button
            type="button"
            className="k-icon-btn is-sm"
            aria-label={t("browse.closeSearch")}
            onClick={clearResults}
          >
            <X size={14} strokeWidth={1.75} trigger="parent" />
          </button>
        </div>
      )}
      <WindowIsland viewerOpen={viewerOpen} />

      {/* 新作与推荐各是一面墙，去过就一直挂着；换到别的去处时只是藏起来，回来时停在原处。 */}
      {HOMES.map(
        (key) =>
          visited.has(key) && (
            <PageSurface
              key={key}
              className="pw-view"
              data-away={home === key ? undefined : ""}
              aria-hidden={home !== key || undefined}
              inert={home !== key}
            >
              <WallActiveContext value={home === key}>
                <FeedView feed={FEEDS[key]} safe={safe} collecting={collecting} onArtist={viewArtist} />
              </WallActiveContext>
            </PageSurface>
          ),
      )}
      {results && (
        <PageSurface className="pw-view">
          {results.kind === "works" ? (
            <FeedView
              feed={{ kind: "search", word: results.word }}
              safe={safe}
              collecting={collecting}
              onArtist={viewArtist}
            />
          ) : (
            <ArtistResults key={results.word} word={results.word} onArtist={viewArtist} />
          )}
        </PageSurface>
      )}
      {!results && place === "ranking" && (
        <PageSurface className="pw-view">
          {/* 只读全年龄榜：R-18 榜不在这里。周期与自动收图在罗盘胶囊里。 */}
          <FeedView
            feed={{ kind: "ranking", period, explicit: false }}
            safe={safe}
            collecting={collecting}
            onArtist={viewArtist}
          />
        </PageSurface>
      )}
      {!results && place === "bookmarks" && (
        <PageSurface className="pw-view">
          <FeedView
            feed={{ kind: "bookmarks", private: visibility === "private" }}
            safe={safe}
            collecting={collecting}
            onArtist={viewArtist}
            onlyUncollected={onlyUncollected}
          />
        </PageSurface>
      )}
      {!results && place === "artists" && (
        <PageSurface className="pw-view">
          <ArtistsView
            safe={safe}
            collecting={collecting}
            status={status}
            artist={artist}
            artistKind={artistKind}
            onArtistKind={setArtistKind}
            filter={directoryFilter}
            onFilter={setDirectoryFilter}
            onArtist={setArtist}
            onSettings={setSettings}
          />
        </PageSurface>
      )}

      <CompassDock
        ref={setCompass}
        place={place}
        onPlace={go}
        selection={selection}
        viewerOpen={viewerOpen || directWork !== null}
        ranking={{
          period,
          onPeriod: setPeriod,
          auto: autoFor(rankingSubscription, `ranking:${period}`),
          onToggle: (on) => void subs.setRanking(period, on),
          onPickLibrary: pickLibrary,
          onCreateLibrary: createLibraryFor,
        }}
        bookmarks={{
          visibility,
          onVisibility: setVisibility,
          onlyUncollected,
          onOnlyUncollected: setOnlyUncollected,
          auto: autoFor(bookmarksSubscription, "bookmarks"),
          onToggle: (on) => void subs.setBookmarks(on),
          onPickLibrary: pickLibrary,
          onCreateLibrary: createLibraryFor,
        }}
        artists={{
          current: artist,
          kind: artistKind,
          onKind: setArtistKind,
          count: artistCards.filter((card) => !card.gone).length,
          tray,
          onPick: openArtist,
          onOpenDirectory: () => setArtist(null),
        }}
        search={{
          open: searching,
          text,
          kind,
          onOpen: () => setSearching(true),
          onText: setText,
          onKind: setKind,
          onSubmit: submit,
          onClose: closeEditor,
        }}
      />

      {directWork && !directHidden && (
        <DirectWorkViewer
          viewed={directWork}
          collecting={collecting}
          onStep={(delta) =>
            setDirectWork((current) =>
              current
                ? { ...current, page: Math.min(current.work.pageCount - 1, Math.max(0, current.page + delta)) }
                : current,
            )
          }
          onClose={() => setDirectWork(null)}
          onArtist={viewArtistFromDirect}
        />
      )}

      <CollectPrompts collecting={collecting} />
      {subs.creatingLibrary && (
        <CreateLibraryDialog
          onClose={() => {
            setLibraryTarget(null);
            subs.closeLibraryCreate();
          }}
          onCreated={(library) => {
            const target = libraryTarget ? subscriptionById(libraryTarget) : undefined;
            setLibraryTarget(null);
            subs.closeLibraryCreate();
            if (target) void subs.setLibrary([target], library.id, library.name);
          }}
        />
      )}
      {status && settings && (
        <ArtistSettingsDialog
          subscription={settings}
          status={status}
          onClose={() => setSettings(null)}
          onSaved={subs.saved}
        />
      )}
      <PixivNoticeAnchor compass={compass} active={!leaving} />
    </PageFrame>
  );
}

/** 右上毛玻璃浮标：详情开关；详情没开、查看器也没开时兼作窗口按钮宿主。查看器开着时让开。 */
function WindowIsland({ viewerOpen }: { viewerOpen: boolean }) {
  const { t } = useTranslation(["workspace", "subscriptions"]);
  const inspector = usePixivInspectorContext();
  return (
    <div
      className="pw-window-island"
      data-away={viewerOpen || undefined}
      aria-hidden={viewerOpen || undefined}
      inert={viewerOpen}
    >
      <button
        type="button"
        className="k-icon-btn is-sm"
        aria-label={t("workspace:inspector.title")}
        aria-pressed={inspector?.open ?? false}
        onClick={inspector?.toggle}
      >
        <PanelRight size={15} strokeWidth={1.75} trigger="parent" />
      </button>
      {!inspector?.open && !viewerOpen && <WinCtrls />}
    </div>
  );
}

/** 搜索框认出的作品直接打开的查看器；只有这一件作品，翻页在它的各页之间。 */
function DirectWorkViewer({
  viewed,
  collecting,
  onStep,
  onClose,
  onArtist,
}: {
  viewed: { work: PixivWork; page: number };
  collecting: Collecting;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
  onArtist: (artist: ArtistHead) => void;
}) {
  const inspector = usePixivInspectorContext();
  const owner = useMemo(() => ({}), []);
  const reportViewer = inspector?.reportViewer;
  useLayoutEffect(() => {
    reportViewer?.(owner, true);
    return () => reportViewer?.(owner, false);
  }, [reportViewer, owner]);
  const { track } = collecting;
  useLayoutEffect(() => track([[viewed.work]]), [track, viewed.work]);
  return (
    <PixivViewer
      work={viewed.work}
      page={viewed.page}
      position={{ index: viewed.page, total: viewed.work.pageCount }}
      onStep={onStep}
      onBack={onClose}
      collected={collecting.collected.get(viewed.work.id)}
      busy={collecting.busy.has(viewed.work.id)}
      onCollect={collecting.collect}
      onArtist={onArtist}
      inspectorOpen={inspector?.open ?? false}
      onToggleInspector={inspector?.toggle}
    />
  );
}
