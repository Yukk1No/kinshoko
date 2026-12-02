import { type ReactNode, useCallback, useId, useRef, useState } from "react";
import { errorText } from "../ipc";
import { subscriptionFindArtist } from "../ipc/subscriptions";
import { useTranslation } from "react-i18next";
import type { Feed } from "../bindings/Feed";
import type { RankingPeriod } from "../bindings/RankingPeriod";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { ArtistSettingsDialog } from "../subscriptions/ArtistDialog";
import { useSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import { CreateLibraryDialog } from "../library/CreateLibrary";
import { PageFrame, PageSubbar, PageSurface, PageTopbar } from "../ui/PageFrame";
import { Segmented } from "../ui/Segmented";
import { Switch } from "../ui/Switch";
import { Tip } from "../ui/Tip";
import { useToast } from "../ui/Toast";
import { WinCtrls } from "../ui/WinCtrls";
import { type ArtistHead, ArtistsView } from "./ArtistsView";
import { LibraryChip } from "./LibraryMenu";
import {
  type InspectorControl,
  PixivInspectorProvider,
  usePixivInspectorContext,
  WallActiveContext,
} from "./PixivInspector";
import { FeedView } from "./FeedView";
import { useCollect } from "./useCollect";
import { FeedbackContext, useFeedback } from "./useFeedback";
import { RANKING_TOP, SubscriptionsContext, type Subscriptions, useSubscriptions } from "./useSubscriptions";
import { ArtistResults, SearchBox, type SearchKind } from "./Search";
import { CollectPrompts } from "./WallView";
import { type Place, PlacesSwitch } from "./PlacesSwitch";

/** 新作是关注的人的新作，推荐是 pixiv 的推荐：各是一面墙，往下滚一直读到 pixiv 给的最后一页。 */
const FEEDS: Record<"following" | "recommended", Feed> = {
  following: { kind: "following" },
  recommended: { kind: "recommended" },
};
const HOMES = ["following", "recommended"] as const;

/**
 * 标题行正中的五个去处（#461 2026-11-18，见 `PlacesSwitch`）。新作与推荐各是一面墙。订阅不另设“管理”页
 * （维护者 2026-11-22）：画师页管画师，榜单页、我的收藏页顶上有开关，全貌在头像卡打开的设置 › 订阅。
 */
export type { Place };
type Home = "following" | "recommended";
type Visibility = "public" | "private";

const isHome = (place: Place): place is Home => place === "following" || place === "recommended";

/**
 * 订阅页的主区（#461）：没有侧栏，墙占满，标题行正中是五个去处。
 * 榜单、我的收藏、画师各自换一面墙（第 4 步）；离开再回来时，新作与推荐两面墙还停在原处，不重读。
 * 搜索（第 5 步）收在标题行左端，展开时五个去处让开；按回车后墙换成结果，收回时回到原来的去处，结果不保留。
 */
type SharedHome = {
  safe: boolean;
  status: SubscriptionStatus | null;
  subs: Subscriptions;
  /** 详情面板的开合与宽度（与图片页共用）；不给时只记在这一页。 */
  inspector?: InspectorControl;
  /** 把页面主区与详情面板并排放进窗口（见 `PixivInspectorProvider`）。 */
  frame?: (page: ReactNode, panel: ReactNode) => ReactNode;
};

/**
 * 生产里由 `SubscriptionsMain` 注入共享名单；独立渲染仍可只给 `safe`，这时按原样自己读。
 */
export function PixivHome(props: { safe: boolean } | SharedHome) {
  return "subs" in props ? <PixivHomeView {...props} /> : <StandalonePixivHome safe={props.safe} />;
}

function StandalonePixivHome({ safe }: { safe: boolean }) {
  const [status] = useSubscriptionStatus();
  const subs = useSubscriptions(safe, status ? `${status.checking}:${status.newCount}` : null);
  return <PixivHomeView safe={safe} status={status} subs={subs} />;
}

function PixivHomeView({ safe, status, subs, inspector, frame }: SharedHome) {
  const { t } = useTranslation("subscriptions");
  const toast = useToast();
  const [place, setPlace] = useState<Place>("following");
  const [period, setPeriod] = useState<RankingPeriod>("day");
  const [visibility, setVisibility] = useState<Visibility>("public");
  /** 我的收藏的“仅看未收”（#955）：换公开 / 非公开时开关不变，墙与预算重新来。 */
  const [onlyUncollected, setOnlyUncollected] = useState(false);
  const [artist, setArtist] = useState<ArtistHead | null>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  /** 去过的新作、推荐：第一次去时才挂上，之后一直挂着。 */
  const [visited, setVisited] = useState<ReadonlySet<Home>>(() => new Set(["following"]));
  const feedback = useFeedback(subs);
  /** 画师页 ⋯ 里打开的“收取范围”。 */
  const [settings, setSettings] = useState<Subscription | null>(null);
  const collecting = useCollect(undefined, feedback);
  const [searching, setSearching] = useState(false);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<SearchKind>("works");
  /** 按回车后的查找；为空时墙是当前去处。 */
  const [results, setResults] = useState<{ word: string; kind: SearchKind } | null>(null);
  /** 在“画师”页里打开的搜索是原地筛选名单。 */
  const filtering = place === "artists" && !results;

  /** 每次收起搜索或再按一次回车加一：之前发出的“按 ID 找画师”回来也不再用。 */
  const lookup = useRef(0);
  const closeSearch = useCallback(() => {
    lookup.current += 1;
    setSearching(false);
    setText("");
    setResults(null);
  }, []);
  const submit = () => {
    const word = text.trim();
    const ask = ++lookup.current;
    // 画师主页链接或数字 ID：直接打开这位画师。
    if (kind === "artists" && /^\d+$|pixiv\.net\//.test(word)) {
      subscriptionFindArtist(word).then(
        (found) => {
          if (ask !== lookup.current) return;
          closeSearch();
          setArtist(found);
          setPlace("artists");
        },
        (error: unknown) => {
          if (ask === lookup.current) toast.error(t("browse.findArtistFailed", { error: errorText(error) }));
        },
      );
      return;
    }
    setResults({ word, kind });
  };

  const go = (next: Place) => {
    setPlace(next);
    if (isHome(next) && !visited.has(next)) setVisited(new Set(visited).add(next));
  };
  /** 画师眼下看着的新作或推荐；在别的去处或搜索结果上时为空。 */
  const home = isHome(place) && !results ? place : null;
  const viewArtist = useCallback(
    (a: ArtistHead) => {
      closeSearch();
      setArtist(a);
      setPlace("artists");
    },
    [closeSearch],
  );

  return (
    <SubscriptionsContext value={subs}>
      <FeedbackContext value={feedback}>
        <PixivInspectorProvider control={inspector} collecting={collecting} frame={frame}>
          <PageFrame className="pw-page">
            {/* 标题行就是主窗口顶栏：空白处拖动窗口，右端是窗口按钮。 */}
            <PageTopbar className="pw-tabs" ref={setBar}>
              <SearchBox
                open={searching}
                text={text}
                kind={kind}
                filtering={filtering}
                onOpen={() => setSearching(true)}
                onText={(next) => {
                  setText(next);
                  // 在“画师”页里一打字就回到名单筛选。
                  if (filtering && next.trim()) setArtist(null);
                }}
                onKind={setKind}
                onSubmit={submit}
                onClose={closeSearch}
              />
              {/* 标题行一次只放一样东西：搜索展开时五个去处让开。 */}
              {!searching && <PlacesSwitch bar={bar} value={place} onChange={go} />}
              <div className="pw-tabs-end" data-tauri-drag-region>
                <TopbarWinCtrls />
              </div>
            </PageTopbar>
            {/* 新作与推荐各是一面墙，去过就一直挂着；换到别的去处时只是藏起来（不用 display: none，那样滚动位置会丢），
                回来时停在原处。藏着的墙不读下一页。 */}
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
                <PageSubbar className="pw-subbar">
                  <Segmented<RankingPeriod>
                    label={t("browse.rankingPeriod")}
                    value={period}
                    onChange={setPeriod}
                    options={[
                      { value: "day", label: t("browse.day") },
                      { value: "week", label: t("browse.week") },
                      { value: "month", label: t("browse.month") },
                    ]}
                  />
                  <RankingSwitch subs={subs} period={period} />
                </PageSubbar>
                {/* 只读全年龄榜：R-18 榜不在这里（安全模式也不必再藏一次）。 */}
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
                <PageSubbar className="pw-subbar">
                  <FilterSwitch
                    label={t("browse.onlyUncollected")}
                    checked={onlyUncollected}
                    onChange={setOnlyUncollected}
                  />
                  <Segmented<Visibility>
                    label={t("browse.bookmarksVisibility")}
                    value={visibility}
                    onChange={setVisibility}
                    options={[
                      { value: "public", label: t("browse.public") },
                      { value: "private", label: t("browse.private") },
                    ]}
                  />
                  <SubbarSwitch
                    label={t("browse.syncBookmarks")}
                    hint={t("browse.syncBookmarksHint")}
                    checked={!!subs.bookmarks()}
                    disabled={!subs.ready || subs.pending(subs.bookmarks()?.id ?? "bookmarks")}
                    onChange={(on) => void subs.setBookmarks(on)}
                    subscription={subs.bookmarks()}
                  />
                </PageSubbar>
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
                  filter={searching ? text : ""}
                  onArtist={setArtist}
                  onSettings={setSettings}
                />
              </PageSurface>
            )}
            <CollectPrompts collecting={collecting} />
            {subs.creatingLibrary && (
              <CreateLibraryDialog onClose={subs.closeLibraryCreate} onCreated={subs.closeLibraryCreate} />
            )}
            {status && settings && (
              <ArtistSettingsDialog
                subscription={settings}
                status={status}
                onClose={() => setSettings(null)}
                onSaved={subs.saved}
              />
            )}
          </PageFrame>
        </PixivInspectorProvider>
      </FeedbackContext>
    </SubscriptionsContext>
  );
}

/** 窗口按钮在顶栏右端；详情面板开着时移到面板头部，与图片页相同。 */
function TopbarWinCtrls() {
  const inspector = usePixivInspectorContext();
  return inspector?.open ? null : <WinCtrls />;
}

/** 榜单页顶上的“自动收日榜 / 周榜 / 月榜”（#461 第 6 步），跟着选中的周期换。 */
function RankingSwitch({ subs, period }: { subs: Subscriptions; period: RankingPeriod }) {
  const { t } = useTranslation("subscriptions");
  const sub = subs.ranking(period);
  return (
    <SubbarSwitch
      label={t("browse.autoRanking", { ranking: t(`browse.${period}`) })}
      hint={t("browse.autoRankingHint", { count: sub?.target.kind === "pixivRanking" ? sub.target.top : RANKING_TOP })}
      checked={!!sub}
      disabled={!subs.ready || subs.pending(sub?.id ?? `ranking:${period}`)}
      onChange={(on) => void subs.setRanking(period, on)}
      subscription={sub}
    />
  );
}

/** 第二行左端的筛选开关（“仅看未收”）：点文字也能拨。 */
function FilterSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="pw-subbar-filter">
      <Switch id={id} checked={checked} label={label} onCheckedChange={onChange} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** 第二行右端的就地订阅开关：点文字也能拨。开着时旁边是“收进「某库」”，点开能换库；关着时补充说明在悬停提示里。 */
function SubbarSwitch({
  label,
  hint,
  checked,
  disabled,
  onChange,
  subscription,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  subscription: Subscription | undefined;
}) {
  const id = useId();
  // 关着时收多少、从哪天收起只在悬停提示里说（interface-text-rules：不写解释性描述）。开着时不弹。
  // 一直包着 Tip：拨开关时不换掉这一行，焦点留在开关上。
  return (
    <Tip label={subscription ? null : hint} align="end">
      <div className="pw-subbar-switch">
        <Switch id={id} checked={checked} disabled={disabled} label={label} onCheckedChange={onChange} />
        <label htmlFor={id}>{label}</label>
        {subscription && <LibraryChip subscription={subscription} />}
      </div>
    </Tip>
  );
}
