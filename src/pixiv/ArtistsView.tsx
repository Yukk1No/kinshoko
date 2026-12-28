import { useContext } from "react";
import { WallActiveContext } from "./PixivInspector";
import { Users } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { Subscription } from "../bindings/Subscription";
import { ArtistHeroCard, type ArtistWorkKind } from "./ArtistHeroCard";
import { ArtistIndex } from "./ArtistIndex";
import { FeedView } from "./FeedView";
import { PixivEmpty } from "./Status";
import type { Collecting } from "./useCollect";
import { useArtistProfile } from "./useArtistProfile";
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
  /** 插画 / 漫画状态提升到页面，左上的岛与卷首名片同源。 */
  artistKind: ArtistWorkKind;
  onArtistKind: (kind: ArtistWorkKind) => void;
  /** 正在看的画师；为空时显示名单。 */
  artist: ArtistHead | null;
  onArtist: (artist: ArtistHead | null) => void;
  /** 单画师页的卷首名片还露不露在顶行下面：左上的岛按它换样子。 */
  onHeroShown: (shown: boolean) => void;
  /** 改一位画师的收取范围（漫画、R-18）。 */
  onSettings: (subscription: Subscription) => void;
  /** 名录一位也没有时空状态里的“订阅画师”。 */
  onAddArtist: () => void;
}) {
  return artist ? (
    <ArtistWorks
      safe={safe}
      collecting={collecting}
      artist={artist}
      kind={artistKind}
      onKind={onArtistKind}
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

export const artistFeed = (userId: string, kind: ArtistWorkKind) =>
  ({ kind: "artist", userId, manga: kind === "manga" }) as const;

/**
 * 一位画师在 pixiv 上的作品，从新到旧；插画（含动图）与漫画分开读。卷首名片放在墙头插槽里（#957）。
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
  onHeroShown: (shown: boolean) => void;
  onSettings: (subscription: Subscription) => void;
  directoryControl: ArtistDirectoryControl;
}) {
  const { t } = useTranslation("subscriptions");
  const profile = useArtistProfile(artist.userId);
  const feed = artistFeed(artist.userId, kind);
  const active = useContext(WallActiveContext);
  return (
    // 换了作品类型 `FeedView` 就换一面新墙。卷首名片在作品列表之外，随墙向下滚动退场；资料晚到时只刷新名片，不挡作品首屏。
    <FeedView
      feed={feed}
      safe={safe}
      collecting={collecting}
      header={
        <ArtistHeroCard
          artist={artist}
          profile={profile.value}
          kind={kind}
          onKind={onKind}
          onShown={(shown) => active && onHeroShown(shown)}
          onSettings={onSettings}
          directoryControl={directoryControl}
        />
      }
      empty={
        <PixivEmpty
          icon={<Users size={24} strokeWidth={1.75} trigger="none" />}
          title={t(feed.manga ? "browse.emptyArtistManga" : "browse.emptyArtistIllust")}
        />
      }
    />
  );
}
