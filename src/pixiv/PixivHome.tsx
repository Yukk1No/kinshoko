import { useArtistVisit } from "../subscriptions/artistJump";
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { errorText } from "../ipc";
import { subscriptionFindArtist } from "../ipc/subscriptions";
import { subscriptionWork } from "../ipc/pixivBrowse";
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
import { useToast } from "../ui/Toast";
import { rememberSearch } from "./compass/searchHistory";
import { XSmall } from "kubai-icons-react/line";
import { type ArtistHead, ArtistsView } from "./ArtistsView";
import { type InspectorControl, PixivInspectorProvider, usePixivInspectorContext } from "./PixivInspector";
import { PixivSelectionProvider, usePixivSelectionContext } from "./selectionReporting";
import { FeedView } from "./FeedView";
import { useCollect, type Collecting } from "./useCollect";
import { FeedbackContext, useFeedback } from "./useFeedback";
import { SubscriptionsContext, type Subscriptions, useSubscriptions } from "./useSubscriptions";
import { ArtistResults } from "./Search";
import { CollectPrompts } from "./WallView";
import { CompassDock } from "./compass/CompassDock";
import { usePlaceEmpty } from "./placeEmpty";
import { CompassTop } from "./compass/CompassTop";
import type { CompassAccount, CompassDensity } from "./compass/types";
import { SubscriptionCanvasFrame } from "./SubscriptionCanvasFrame";
import type { CompassPlace, SearchKind, SearchQuery } from "./compass/types";
import type { ArtistWorkKind } from "./ArtistHeroCard";
import { PixivNoticeAnchor } from "./PixivNoticeAnchor";
import { ArtistCardFlight } from "./ArtistCardFlight";
import { HeldViews } from "./HeldViews";
import { SearchFlight, type SearchFlightHandle } from "./SearchFlight";
import { DirectWorkViewer, directPageId } from "./DirectWorkViewer";
import { usePixivArtistDirectory } from "./usePixivArtistDirectory";

/** 新作是关注的人的新作，推荐是 pixiv 的推荐：各是一面墙，往下滚一直读到 pixiv 给的最后一页。 */
const FEEDS: Record<"following" | "recommended", Feed> = {
  following: { kind: "following" },
  recommended: { kind: "recommended" },
};
/** 画师名录这一处的 key；一位画师的页在后面接上画师 ID。 */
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
  const toast = useToast();
  const visit = useArtistVisit();
  const [returnable, setReturnable] = useState(!!visit);
  const [place, setPlace] = useState<Place>(visit ? "artists" : "following");
  const [period, setPeriod] = useState<RankingPeriod>("day");
  const [visibility, setVisibility] = useState<Visibility>("public");
  /** 我的收藏的“仅看未收”（#955）：换公开 / 非公开时开关不变，墙与预算重新来。 */
  const [onlyUncollected, setOnlyUncollected] = useState(false);
  const [artist, setArtist] = useState<ArtistHead | null>(visit?.artist ?? null);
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
  const [visited, setVisited] = useState<ReadonlySet<Home>>(() => new Set(visit ? [] : ["following"]));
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
  const [searching, setSearching] = useState(false);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<SearchKind>("works");
  /** 按回车后的全站查找；为空时墙是当前去处。结果胶囊留到亲手关掉。 */
  const [results, setResults] = useState<{ word: string; kind: SearchKind } | null>(null);
  /** 搜索框认出的作品、从图库点“pixiv 作品”来看的作品，直接开在查看器里。 */
  const [directWork, setDirectWork] = useState<{ work: PixivWork; page: number } | null>(
    visit?.work ? { work: visit.work, page: 0 } : null,
  );
  /** 左上的岛里“新建图库”要把建好的库交给哪条自动收图订阅。 */
  const [libraryTarget, setLibraryTarget] = useState<string | null>(null);
  const [compass, setCompass] = useState<HTMLDivElement | null>(null);
  const selection = usePixivSelectionContext()?.selection ?? null;
  const inspector = usePixivInspectorContext();
  const reduced = useReducedMotion();
  const viewerOpen = inspector?.viewerOpen ?? false;
  const directHidden = directWork !== null && safe && directWork.work.explicit;
  useLayoutEffect(() => {
    if (directHidden) setDirectWork(null);
  }, [directHidden]);

  const searchFlight = useRef<SearchFlightHandle>(null);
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
    setReturnable(false);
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

  const submit = (query: SearchQuery) => {
    setReturnable(false);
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
      // 只记关键词：链接和数字 ID 走上面两支，只打开一件作品或一位画师，不记。
      rememberSearch(query);
      searchFlight.current?.submit();
      setResults({ word: query.word, kind: query.kind });
      setSearching(false);
    }
  };

  const go = (next: Place) => {
    clearResults();
    setReturnable(false);
    setPlace(next);
    if (isHome(next) && !visited.has(next)) setVisited(new Set(visited).add(next));
  };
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
    onFindArtists: () => {
      setKind("artists");
      setText("");
      setSearching(true);
    },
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
    onPick: openArtist,
    onBackToLibrary: returnable && visit ? () => visit.back() : undefined,
    onOpenDirectory: () => {
      setReturnable(false);
      setArtist(null);
    },
    heroShown,
  };

  const inIndex = !results && place === "artists" && !artist;
  if (inIndex && !indexVisited) setIndexVisited(true);
  const viewKey = results
    ? `results:${results.kind}:${results.word}`
    : place === "artists"
      ? INDEX_KEY + (artist?.userId ?? "")
      : place;
  const feedProps = { safe, collecting, onArtist: viewArtist };
  const views = [
    ...HOMES.filter((key) => visited.has(key)).map((key) => ({
      key,
      keep: true,
      node: <FeedView {...feedProps} feed={FEEDS[key]} empty={empty[key]} />,
    })),
    // 名录去过也一直挂着：看完一位画师回来，停在原来翻到的地方。
    ...(indexVisited || inIndex ? [{ key: INDEX_KEY, keep: true, node: artistsView(null) }] : []),
    ...(home || inIndex ? [] : [{ key: viewKey, node: placeView() }]),
  ];
  function placeView() {
    if (results?.kind === "works")
      return <FeedView {...feedProps} feed={{ kind: "search", word: results.word }} empty={empty.results} />;
    if (results) return <ArtistResults word={results.word} onArtist={viewArtist} empty={empty.results} />;
    if (place === "ranking")
      // 只读全年龄榜：R-18 榜不在这里。周期与自动收图在左上的岛里。
      return <FeedView {...feedProps} feed={{ kind: "ranking", period, explicit: false }} empty={empty.ranking} />;
    if (place === "bookmarks")
      return (
        <FeedView
          {...feedProps}
          feed={{ kind: "bookmarks", private: visibility === "private" }}
          onlyUncollected={onlyUncollected}
          empty={empty.bookmarks}
        />
      );
    return artistsView(artist);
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
            <button type="button" className="pw-top-btn pw-result-word" onClick={() => setSearching(true)}>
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
      <HeldViews views={views} current={viewKey} resetKey={safe} carried={carried} />
      <ArtistCardFlight
        viewKey={viewKey}
        indexKey={INDEX_KEY}
        artistId={!results && place === "artists" ? (artist?.userId ?? null) : null}
        scopeKey={safe}
        onCarry={setCarried}
      />

      <CompassDock
        ref={setCompass}
        leaving={leaving}
        place={place}
        onPlace={go}
        results={results !== null}
        selection={selection}
        viewerOpen={viewerOpen || directWork !== null}
        ranking={rankingControls}
        bookmarks={bookmarkControls}
        artists={artistControls}
        account={account}
        density={density}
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

      <SearchFlight ref={searchFlight} word={results?.word ?? null} viewKey={viewKey} searching={searching} />

      <DirectWorkViewer
        viewed={directHidden ? null : directWork}
        locate={locateDirect}
        safe={safe}
        collecting={collecting}
        onStep={(delta) =>
          setDirectWork((current) =>
            current
              ? { ...current, page: Math.min(current.work.pageCount - 1, Math.max(0, current.page + delta)) }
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
