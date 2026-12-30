import { useInitialSubscription, useSubscriptionHistory } from "../shell/useNavigationHistory";
import { useArtistVisit } from "../subscriptions/artistJump";
import { type ComponentProps, type ReactNode, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Feed } from "../bindings/Feed";
import type { PixivWork } from "../bindings/PixivWork";
import type { RankingPeriod } from "../bindings/RankingPeriod";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { ArtistDialog, ArtistSettingsDialog } from "../subscriptions/ArtistDialog";
import { useSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import { CreateLibraryDialog } from "../library/CreateLibrary";
import { useReducedMotion } from "../ui/reducedMotion";
import { XSmall } from "kubai-icons-react/line";
import { artistFeed, type ArtistHead, ArtistsView } from "./ArtistsView";
import {
  type InspectorControl,
  PixivInspectorProvider,
  usePixivInspectorContext,
  WallActiveContext,
} from "./PixivInspector";
import { PixivSelectionProvider, usePixivSelection } from "./selectionReporting";
import { FeedView } from "./FeedView";
import { useCollect, type Collecting } from "./useCollect";
import { FeedbackContext, useFeedback } from "./useFeedback";
import { SubscriptionsContext, type Subscriptions, useSubscriptions } from "./useSubscriptions";
import { focusWallCard } from "../wall/wallFocus";
import { ArtistResults } from "./Search";
import { CollectPrompts } from "./WallView";
import { CompassDock } from "./compass/CompassDock";
import { usePlaceEmpty } from "./placeEmpty";
import { CompassTop } from "./compass/CompassTop";
import type { CompassAccount, CompassDensity, CompassPlace, SearchQuery } from "./compass/types";
import { SubscriptionCanvasFrame } from "./SubscriptionCanvasFrame";
import type { ArtistWorkKind } from "./ArtistHeroCard";
import { PixivNoticeAnchor } from "./PixivNoticeAnchor";
import { ArtistCardFlight } from "./ArtistCardFlight";
import { HeldViews } from "./HeldViews";
import { SearchFlight, type SearchFlightHandle } from "./SearchFlight";
import { DirectWorkViewer, directPageId } from "./DirectWorkViewer";
import { usePixivSearch } from "./usePixivSearch";
import { usePixivArtistDirectory } from "./usePixivArtistDirectory";

/** 新作是关注的人的新作，推荐是 pixiv 的推荐：各是一面墙，往下滚一直读到 pixiv 给的最后一页。 */
const FEEDS: Record<"following" | "recommended", Feed> = {
  following: { kind: "following" },
  recommended: { kind: "recommended" },
};
/** 画师名录的交接身份。 */
const INDEX_KEY = "artists:";
const HOMES = ["following", "recommended"] as const;

export type Place = CompassPlace;
type Home = "following" | "recommended";
type Visibility = "public" | "private";

const isHome = (place: Place): place is Home => place === "following" || place === "recommended";

/**
 * 订阅页的主区（#959，订阅页补充件 M1）：没有顶栏的画布。顶部透明的 56 px 里，左上的岛放当前去处的选项或搜索结果，
 * 右上的角岛放详情开关与窗口按钮（`SubscriptionCanvasFrame`）；五个去处、全站搜索与 pixiv 账号在底部居中的罗盘 Dock，
 * 图片大小在右下角；多选时 Dock 接管批量动作。新作与推荐两面墙离开再回来时还停在原处，不重读。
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
  /** Dock 最右的 pixiv 账号格；登录着时由 `SubscriptionsMain` 给。 */
  account?: CompassAccount | null;
  /** 右下角的图片大小（与图片页共用一个设置）。 */
  density?: CompassDensity | null;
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

function PixivHomeView({ safe, status, subs, inspector, frame, leaving, account, density }: SharedHome) {
  const visit = useArtistVisit();
  const feedback = useFeedback(subs, status?.login.state === "expired");
  const collecting = useCollect(feedback, status, safe);
  return (
    <SubscriptionsContext value={subs}>
      <FeedbackContext value={feedback}>
        <PixivInspectorProvider control={inspector} collecting={collecting} frame={frame}>
          <PixivSelectionProvider>
            <HomeCanvas
              key={visit?.visitId}
              safe={safe}
              status={status}
              subs={subs}
              collecting={collecting}
              leaving={leaving}
              account={account ?? null}
              density={density ?? null}
            />
          </PixivSelectionProvider>
        </PixivInspectorProvider>
      </FeedbackContext>
    </SubscriptionsContext>
  );
}

function HomeCompassDock(props: Omit<ComponentProps<typeof CompassDock>, "selection">) {
  const selection = usePixivSelection();
  return <CompassDock {...props} selection={selection} />;
}

// 只有从搜索打开画师时才保留分页。普通换词仍让旧查询随视图失活，丢弃迟到的回复。
function SearchResults({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const active = useContext(WallActiveContext);
  const wasActive = useRef(active);
  const origin = useRef<{ button: HTMLElement; scroller: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const returning = active && !wasActive.current;
    wasActive.current = active;
    if (!returning) return;
    if (!origin.current) {
      focusWallCard(root.current);
      return;
    }
    const { button, scroller, top } = origin.current;
    origin.current = null;
    scroller.scrollTop = top;
    button.focus({ preventScroll: true });
  }, [active]);

  return (
    <div
      ref={root}
      style={{ display: "contents" }}
      onClickCapture={(event) => {
        const button = (event.target as Element).closest<HTMLElement>(".pw-dir-open, .pw-dir-name");
        const scroller = button?.closest<HTMLElement>(".pw-results");
        if (button && scroller) origin.current = { button, scroller, top: scroller.scrollTop };
      }}
    >
      {children}
    </div>
  );
}

function HomeCanvas({
  safe,
  status,
  subs,
  collecting,
  leaving = false,
  account,
  density,
}: {
  safe: boolean;
  status: SubscriptionStatus | null;
  subs: Subscriptions;
  collecting: Collecting;
  leaving?: boolean;
  account: CompassAccount | null;
  density: CompassDensity | null;
}) {
  const { t } = useTranslation("subscriptions");
  const visit = useArtistVisit();
  const [returnable, setReturnable] = useState(!!visit);
  const initial = useInitialSubscription();
  const [place, setPlace] = useState<Place>(visit ? "artists" : (initial?.place ?? "following"));
  const [period, setPeriod] = useState<RankingPeriod>("day");
  const [visibility, setVisibility] = useState<Visibility>("public");
  /** 我的收藏的“仅看未收”（#955）：换公开 / 非公开时开关不变，墙与预算重新来。 */
  const [onlyUncollected, setOnlyUncollected] = useState(false);
  const [artist, setArtist] = useState<ArtistHead | null>(visit?.artist ?? initial?.artist ?? null);
  /** 画师卷首名片与左上的岛共用的作品类型（#957 / #959）：同一状态源。 */
  const [artistKind, setArtistKind] = useState<ArtistWorkKind>("illust");
  /** 单画师页的卷首名片是否还露在顶行下面：露着时左上的岛只放返回，滚出后才写头像、名字与作品类型。 */
  const [heroShown, setHeroShown] = useState(true);
  // 换了一位画师，新的一页从名片露着开始：上一位滚出的状态不带过来，左上的岛也就不在两位画师之间形变（#195）。
  const [heroOf, setHeroOf] = useState(artist?.userId);
  if (heroOf !== artist?.userId) {
    setHeroOf(artist?.userId);
    setHeroShown(true);
  }
  /** 去过的新作、推荐：第一次去时才挂上，之后一直挂着。 */
  const [visited, setVisited] = useState<ReadonlySet<Home>>(() => new Set(isHome(place) ? [place] : []));
  const [indexVisited, setIndexVisited] = useState(false);
  /** 这一处是画师卡片与名片互换过来的（ArtistCardFlight）。 */
  const [carried, setCarried] = useState<string | null>(null);
  /** 画师页 ⋯ 里打开的“收取范围”。 */
  const [settings, setSettings] = useState<Subscription | null>(null);
  const [addingArtist, setAddingArtist] = useState(false);
  const openAddArtist = useCallback(() => setAddingArtist(true), []);
  const { directoryControl, directoryView, directoryTop, subscribeThroughDirectory, tray } = usePixivArtistDirectory({
    status,
    safe,
    subs,
    onAdd: openAddArtist,
  });
  /** 搜索框认出的作品、从图库点“pixiv 作品”来看的作品，直接开在查看器里。 */
  const [directWork, setDirectWork] = useState<{ work: PixivWork; page: number } | null>(
    visit?.work ? { work: visit.work, page: 0 } : null,
  );
  /** 左上的岛里“新建图库”要把建好的库交给哪条自动收图订阅。 */
  const [libraryTarget, setLibraryTarget] = useState<string | null>(null);
  const [compass, setCompass] = useState<HTMLDivElement | null>(null);
  const inspector = usePixivInspectorContext();
  const reduced = useReducedMotion();
  const viewerOpen = inspector?.viewerOpen ?? false;
  const directHidden = directWork !== null && safe && directWork.work.explicit;
  useLayoutEffect(() => {
    if (directHidden) setDirectWork(null);
  }, [directHidden]);

  const owner = status && status.login.state !== "loggedOut" ? status.login.account.userId : null;
  const scope = JSON.stringify([owner, safe]);
  const [source, setSource] = useState<{
    scope: string;
    query: Extract<SearchQuery, { word: string }>;
    place: Place;
    artist: ArtistHead | null;
    artistKind: ArtistWorkKind;
  } | null>(null);
  if (source && source.scope !== scope) setSource(null);

  const searchFlight = useRef<SearchFlightHandle>(null);
  const openArtist = useCallback((a: ArtistHead) => {
    setReturnable(false);
    setArtist(a);
    setArtistKind("illust");
    setPlace("artists");
  }, []);
  const {
    editor,
    result: results,
    clear: clearResults,
    restore,
    findArtists,
  } = usePixivSearch({
    safe,
    owner,
    onKeyword: () => {
      setReturnable(false);
      setSource(null);
      searchFlight.current?.submit();
    },
    onArtist: (a) => {
      setSource(null);
      openArtist(a);
    },
    onWork: (work) => {
      setSource(null);
      setDirectWork({ work, page: 0 });
      setReturnable(false);
    },
  });
  const viewArtist = useCallback(
    (a: ArtistHead) => {
      setSource(results ? { scope, query: results, place, artist, artistKind } : null);
      clearResults();
      openArtist(a);
    },
    [clearResults, openArtist, results, scope, place, artist, artistKind],
  );
  const viewArtistFromDirect = useCallback(
    (a: ArtistHead) => {
      setDirectWork(null);
      // 从图库来看作品时，下面就是这位画师的页，留着“返回图库”。
      if (!returnable || a.userId !== visit?.artist.userId) viewArtist(a);
    },
    [viewArtist, returnable, visit?.artist.userId],
  );
  /** 从图库来看这件作品的，关上就回到原来那张图。 */
  const closeDirect = () => {
    if (!returnable || !visit?.work) return setDirectWork(null);
    // 图片飞回图片墙，下面的画师页不再露出来。减弱动效时没有飞行，查看器留着随整页淡出。
    if (!reduced) setDirectWork(null);
    visit.back(true);
  };

  /** 从图库来看的作品从原来那张图飞出、飞回。多页的作品不知道原图是第几页，仍淡入淡出，免得飞到一半换了画面。 */
  const locateDirect = (id: string) =>
    visit?.work?.pageCount === 1 && id === directPageId(visit.work, 0) ? visit.tile() : null;

  const go = (next: Place) => {
    setSource(null);
    clearResults();
    setReturnable(false);
    setPlace(next);
    if (isHome(next) && !visited.has(next)) setVisited(new Set(visited).add(next));
  };
  useSubscriptionHistory({ section: "subscriptions", place, artist: place === "artists" ? artist : null }, (target) => {
    go(target.place);
    setArtist(target.artist);
    setArtistKind("illust");
  });
  /** 画师眼下看着的新作或推荐；在别的去处或搜索结果上时为空。 */
  const home = isHome(place) && !results ? place : null;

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
  const rankingControls = {
    period,
    onPeriod: setPeriod,
    auto: autoFor(rankingSubscription, `ranking:${period}`),
    onToggle: (on: boolean) => void subs.setRanking(period, on),
    onPickLibrary: pickLibrary,
    onCreateLibrary: createLibraryFor,
  };
  const bookmarkControls = {
    visibility,
    onVisibility: setVisibility,
    onlyUncollected,
    onOnlyUncollected: setOnlyUncollected,
    auto: autoFor(bookmarksSubscription, "bookmarks"),
    onToggle: (on: boolean) => void subs.setBookmarks(on),
    onPickLibrary: pickLibrary,
    onCreateLibrary: createLibraryFor,
  };
  const empty = usePlaceEmpty({
    results,
    onClearSearch: clearResults,
    onFindArtists: findArtists,
    visibility,
    onlyUncollected,
    onShowAllBookmarks: () => setOnlyUncollected(false),
  });

  const artistControls = {
    current: artist,
    kind: artistKind,
    onKind: setArtistKind,
    count: directoryView.counts.subscribed,
    tray,
    onPick: viewArtist,
    onBackToSearch: source
      ? () => {
          setSource(null);
          setPlace(source.place);
          setArtist(source.artist);
          setArtistKind(source.artistKind);
          restore(source.query);
        }
      : undefined,
    onBackToLibrary: returnable && visit ? () => visit.back() : undefined,
    onOpenDirectory: () => {
      setSource(null);
      setReturnable(false);
      setArtist(null);
    },
    heroShown,
  };

  const inIndex = !results && place === "artists" && !artist;
  if (inIndex && !indexVisited) setIndexVisited(true);
  const query = results ?? source?.query;
  const feedProps = { safe, collecting, onArtist: viewArtist };
  const resultView = query && {
    key: `results:${query.kind}:${query.word}`,
    keep: true,
    node: (
      <SearchResults>
        {query.kind === "works" ? (
          <FeedView {...feedProps} feed={{ kind: "search", word: query.word }} empty={empty.results} />
        ) : (
          <ArtistResults
            keep={!!source}
            safe={safe}
            directoryControl={directoryControl}
            word={query.word}
            onArtist={viewArtist}
            empty={empty.results}
          />
        )}
      </SearchResults>
    ),
  };
  // 交接与墙使用同一条流的身份；仅看未收与安全模式仍在原墙内更新。
  const detail = results || home || inIndex ? null : placeView();
  const viewKey = (results && resultView?.key) ?? home ?? detail?.key ?? INDEX_KEY;
  const views = [
    ...HOMES.filter((key) => visited.has(key)).map((key) => ({
      key,
      keep: true,
      node: <FeedView {...feedProps} feed={FEEDS[key]} empty={empty[key]} />,
    })),
    // 名录去过也一直挂着：看完一位画师回来，停在原来翻到的地方。
    ...(indexVisited || inIndex ? [{ key: INDEX_KEY, keep: true, node: artistsView(null) }] : []),
    ...(resultView ? [resultView] : []),
    ...(detail ? [detail] : []),
  ];
  function placeView() {
    if (place === "artists" && artist)
      return {
        group: `artist:${artist.userId}`,
        key: JSON.stringify(artistFeed(artist.userId, artistKind)),
        node: artistsView(artist),
      };
    // 只读全年龄榜；收藏的公开与非公开各是一条流。
    const feed: Feed =
      place === "ranking"
        ? { kind: "ranking", period, explicit: false }
        : { kind: "bookmarks", private: visibility === "private" };
    return {
      group: feed.kind,
      key: JSON.stringify(feed),
      node: (
        <FeedView
          {...feedProps}
          feed={feed}
          onlyUncollected={feed.kind === "bookmarks" && onlyUncollected}
          empty={empty[feed.kind]}
        />
      ),
    };
  }
  function artistsView(shown: ArtistHead | null) {
    return (
      <ArtistsView
        safe={safe}
        collecting={collecting}
        directoryControl={directoryControl}
        directoryView={directoryView}
        artist={shown}
        artistKind={artistKind}
        onArtistKind={setArtistKind}
        onArtist={setArtist}
        onSettings={setSettings}
        onAddArtist={openAddArtist}
        onHeroShown={setHeroShown}
      />
    );
  }

  return (
    <SubscriptionCanvasFrame
      viewerOpen={viewerOpen || directWork !== null}
      viewKey={viewKey}
      top={(fit) =>
        results ? (
          <div
            className="pw-top-island pw-result-capsule"
            role="group"
            tabIndex={-1}
            aria-label={t("browse.searchResult", { word: results.word })}
          >
            <button type="button" className="pw-top-btn pw-result-word" onClick={editor.onOpen}>
              <span className="pw-top-text">{t("browse.searchResult", { word: results.word })}</span>
            </button>
            <button
              type="button"
              className="k-icon-btn"
              aria-label={t("browse.closeSearch")}
              onClick={(e) => {
                searchFlight.current?.close(e.detail === 0);
                clearResults();
              }}
            >
              <XSmall size={16} strokeWidth={1.75} trigger="parent" />
            </button>
          </div>
        ) : (
          <CompassTop
            place={place}
            ranking={rankingControls}
            bookmarks={bookmarkControls}
            artists={artistControls}
            directory={directoryTop}
            fit={fit}
          />
        )
      }
    >
      {/* 新作与推荐各是一面墙，去过就一直挂着；换到别的去处时只是藏起来，回来时停在原处。 */}
      <HeldViews views={views} current={viewKey} resetKey={scope} carried={carried} />
      <ArtistCardFlight
        viewKey={viewKey}
        indexKey={INDEX_KEY}
        artistId={!results && place === "artists" ? (artist?.userId ?? null) : null}
        scopeKey={scope}
        onCarry={setCarried}
      />

      <HomeCompassDock
        ref={setCompass}
        leaving={leaving}
        place={place}
        onPlace={go}
        results={results !== null}
        viewerOpen={viewerOpen || directWork !== null}
        ranking={rankingControls}
        bookmarks={bookmarkControls}
        artists={artistControls}
        account={account}
        density={density}
        search={editor}
      />

      <SearchFlight ref={searchFlight} word={results?.word ?? null} viewKey={viewKey} searching={editor.open} />

      <DirectWorkViewer
        viewed={directHidden ? null : directWork}
        locate={locateDirect}
        safe={safe}
        collecting={collecting}
        onStep={(delta) =>
          setDirectWork((current) =>
            current
              ? { ...current, page: Math.min(current.work.pages.length - 1, Math.max(0, current.page + delta)) }
              : current,
          )
        }
        onClose={closeDirect}
        onArtist={viewArtistFromDirect}
      />

      <CollectPrompts collecting={collecting} safe={safe} />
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
      {status && addingArtist && subs.list && directoryControl.rows && (
        <ArtistDialog
          status={status}
          list={subs.list}
          defaultLibraryId={subs.libraryFor("pixivArtist")}
          onClose={() => setAddingArtist(false)}
          onSubscribeArtist={subscribeThroughDirectory}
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
    </SubscriptionCanvasFrame>
  );
}
