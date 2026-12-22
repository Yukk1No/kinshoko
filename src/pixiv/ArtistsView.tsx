import { Users } from "kubai-icons-react/line";
import { type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { Feed } from "../bindings/Feed";
import type { Subscription } from "../bindings/Subscription";
import { usePixivDensity } from "./density";
import { ArtistHeroCard, type ArtistWorkKind } from "./ArtistHeroCard";
import { ArtistIndex } from "./ArtistIndex";
import { PixivEmpty, PixivStatus } from "./Status";
import { PixivWall, type WallSection } from "./PixivWall";
import type { Collecting } from "./useCollect";
import { useArtistProfile } from "./useArtistProfile";
import { useFeedbackContext } from "./useFeedback";
import { usePixivFeed } from "./usePixivFeed";
import { BrowseOwner } from "./firstPage";
import type { ArtistDirectoryControl } from "./useArtistDirectoryControl";
import type { ArtistDirectoryView } from "./useArtistDirectoryView";

/**
 * “画师”这个去处（#461 第 4 步）：订阅了的画师（`ArtistIndex`），点一位看这位画师在 pixiv 上的作品。
 * 罗盘搜索在所有去处都是全站搜索；名录工具卡里的“筛选名录”才只按名字（或 pixiv ID）筛这份名单（`filter`）。
 */
export function ArtistsView({
  safe,
  collecting,
  artist,
  directoryControl,
  directoryView,
  artistKind,
  onArtistKind,
  onArtist,
  onHeroShown,
  onSettings,
  onAddArtist,
}: {
  safe: boolean;
  collecting: Collecting;
  directoryControl: ArtistDirectoryControl;
  directoryView: ArtistDirectoryView;
  /** 插画 / 漫画状态提升到页面，左上的岛与卷首名片同源；不给时只记在这里。 */
  artistKind?: ArtistWorkKind;
  onArtistKind?: (kind: ArtistWorkKind) => void;
  /** 正在看的画师；为空时显示名单。 */
  artist: ArtistHead | null;
  onArtist: (artist: ArtistHead | null) => void;
  /** 单画师页的卷首名片还露不露在顶行下面：左上的岛按它换样子。 */
  onHeroShown?: (shown: boolean) => void;
  /** 改一位画师的收取范围（漫画、R-18）。 */
  onSettings?: (subscription: Subscription) => void;
  /** 名录一位也没有时空状态里的“订阅画师”。 */
  onAddArtist?: () => void;
}) {
  const [innerKind, setInnerKind] = useState<ArtistWorkKind>("illust");
  const kind = artistKind ?? innerKind;
  const changeKind = onArtistKind ?? setInnerKind;
  return artist ? (
    <ArtistWorks
      key={artist.userId}
      safe={safe}
      collecting={collecting}
      artist={artist}
      kind={kind}
      onKind={changeKind}
      onHeroShown={onHeroShown}
      onSettings={onSettings}
      directoryControl={directoryControl}
    />
  ) : (
    <ArtistIndex
      control={directoryControl}
      view={directoryView}
      onOpenArtist={onArtist}
      onSettings={onSettings}
      onAddArtist={onAddArtist}
    />
  );
}

/** 画师页要用的画师：从画师搜索进来时带着头像。 */
export type ArtistHead = Artist & { avatar?: string | null };

/**
 * 一位画师在 pixiv 上的作品，从新到旧；插画（含动图）与漫画分开读。这里直接接 `PixivWall`，
 * 好把卷首名片放进墙头插槽（#957），同时不改 `PixivHome` 看到的组件接口。
 */
function ArtistWorks({
  safe,
  collecting,
  artist,
  kind,
  onKind,
  onHeroShown,
  onSettings,
  directoryControl,
}: {
  safe: boolean;
  collecting: Collecting;
  artist: ArtistHead;
  kind: ArtistWorkKind;
  onKind: (kind: ArtistWorkKind) => void;
  onHeroShown?: (shown: boolean) => void;
  onSettings?: (subscription: Subscription) => void;
  directoryControl?: ArtistDirectoryControl;
}) {
  const profile = useArtistProfile(artist.userId);
  const owner = useContext(BrowseOwner);
  const feed = useMemo<Feed>(
    () => ({ kind: "artist", userId: artist.userId, manga: kind === "manga" }),
    [artist.userId, kind],
  );
  return (
    // 换了作品类型就换一面新墙：选择、详情、看全图与读取状态都跟着旧作品走，不能留下来。墙读流挂在 keyed
    // 子组件里，切插画 / 漫画的第一帧就不会先摆出上一种作品。卷首名片在作品列表之外，随墙向下滚动退场；
    // 资料晚到时只刷新名片，不挡作品首屏。
    <ArtistWorkWall
      key={JSON.stringify([feed, owner])}
      feed={feed}
      safe={safe}
      collecting={collecting}
      header={
        <ArtistHeroCard
          artist={artist}
          profile={profile.value}
          kind={kind}
          onKind={onKind}
          onShown={onHeroShown}
          onSettings={onSettings}
          directoryControl={directoryControl}
        />
      }
    />
  );
}

/** 一种作品类型的一面墙；`key` 换掉时整面墙与读取状态一起重来。 */
function ArtistWorkWall({
  feed,
  safe,
  collecting,
  header,
}: {
  feed: Feed;
  safe: boolean;
  collecting: Collecting;
  header: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const owner = useContext(BrowseOwner);
  const state = usePixivFeed(feed, null, !!owner && safe);
  const sections = useMemo<WallSection[]>(() => [{ key: feed.kind, works: state.works }], [feed.kind, state.works]);
  const density = usePixivDensity();
  const allWorks = useMemo(() => sections.flatMap((s) => s.works), [sections]);
  // 读回来的作品按页交给已收账本（#956）；换墙或卸载时交还。
  const { track } = collecting;
  useEffect(() => track(state.batches), [state.batches, track]);
  const learn = useFeedbackContext()?.learn;
  useEffect(() => learn?.(allWorks.map((w) => [w.artist.userId, w.followed])), [allWorks, learn]);
  const empty = state.done && !state.loading && !state.error && !state.works.length;
  // 一件也没读到就失败了：在卷首名片下面整块说原因（同 WallView）。
  const blank = !state.loading && !!state.error && !state.works.length;
  return (
    <>
      <PixivWall
        interaction={state.interaction}
        sections={sections}
        density={density ?? undefined}
        safe={safe}
        collected={collecting.collected}
        busy={collecting.busy}
        onCollect={collecting.collect}
        onCollectMany={collecting.collectMany}
        batching={collecting.batching}
        onNearEnd={state.more}
        header={header}
        empty={
          empty ? (
            <PixivEmpty
              icon={<Users size={24} strokeWidth={1.75} trigger="none" />}
              title={t(feed.kind === "artist" && feed.manga ? "browse.emptyArtistManga" : "browse.emptyArtistIllust")}
            />
          ) : blank ? (
            <PixivStatus page failed={state.error} retry={state.retry} />
          ) : null
        }
      />
      {!blank && <PixivStatus loading={state.loading} failed={state.error || null} retry={state.retry} />}
    </>
  );
}
