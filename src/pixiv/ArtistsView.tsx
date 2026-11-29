import { ArrowLeft, ExternalLink, FolderInput, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { useLibraryOptions } from "../subscriptions/artistOptions";
import { Menu, MenuCheckboxItem, MenuPopup, MenuSubmenu } from "../ui/Menu";
import { PageSubbar } from "../ui/PageFrame";
import { Segmented } from "../ui/Segmented";
import { Tip } from "../ui/Tip";
import { ArtistIndex } from "./ArtistIndex";
import { FeedView } from "./FeedView";
import { FollowButton, useFollowState } from "./FollowButton";
import { LibraryChip, LibraryChoices, useLibraryChange } from "./LibraryMenu";
import type { Collecting } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { useSubscriptionsContext } from "./useSubscriptions";

type Kind = "illust" | "manga";

/**
 * “画师”这个去处（#461 第 4 步）：订阅了的画师（`ArtistIndex`），点一位看这位画师在 pixiv 上的作品。
 * 在这里打开搜索时，搜索框改为原地按名字（或 pixiv ID）筛选名单（`filter`）。
 */
export function ArtistsView({
  safe,
  collecting,
  artist,
  filter = "",
  status,
  onArtist,
  onSettings,
}: {
  safe: boolean;
  status: SubscriptionStatus | null;
  collecting: Collecting;
  /** 按名字筛选名单；空的不筛。 */
  filter?: string;
  /** 正在看的画师；为空时显示名单。 */
  artist: ArtistHead | null;
  onArtist: (artist: ArtistHead | null) => void;
  /** 改一位画师的收取范围（漫画、R-18）。 */
  onSettings?: (subscription: Subscription) => void;
}) {
  return artist ? (
    <ArtistWorks safe={safe} collecting={collecting} artist={artist} onBack={() => onArtist(null)} />
  ) : (
    <ArtistIndex safe={safe} status={status} filter={filter} onArtist={onArtist} onSettings={onSettings} />
  );
}

/** 画师页要用的画师：从画师搜索进来时带着头像。 */
export type ArtistHead = Artist & { avatar?: string | null };

/** 一位画师在 pixiv 上的作品，从新到旧；插画（含动图）与漫画分开读。 */
function ArtistWorks({
  safe,
  collecting,
  artist,
  onBack,
}: {
  safe: boolean;
  collecting: Collecting;
  artist: ArtistHead;
  onBack: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const [kind, setKind] = useState<Kind>("illust");
  const feedback = useFeedbackContext();
  // 读回来的作品里带着关注状态；还没读到时不显示，免得显示错。
  const following = feedback?.followed(artist.userId) ?? null;
  // 订阅着时旁边写着收进哪个库，点开能换；关注即订阅，取消关注就退订。
  const subscription = useSubscriptionsContext()?.artist(artist.userId);
  const canFollow = !!feedback && following !== null;
  const toggleFollow = () => void (following !== null && feedback?.setFollow(artist, !following));
  return (
    <>
      {/*
       * 两组（#736）：左边返回、身份与安静的关注状态，右边作品类型与在 pixiv 打开。窄时关注与收进哪个库收进“⋯”，
       * 先保住返回、身份、作品类型与打开（容器查询，详情面板打开时主区也会变窄）。
       */}
      <PageSubbar className="pw-subbar pw-artist-bar">
        <div className="pw-artist-bar-start">
          <Tip label={t("browse.allArtists")}>
            <button type="button" className="k-icon-btn" aria-label={t("browse.allArtists")} onClick={onBack}>
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
          </Tip>
          <ArtistAvatar artist={artist} />
          <h2 className="k-title k-name">{artist.name}</h2>
          <div className="pw-artist-bar-extra">
            {feedback && following !== null && (
              <FollowButton
                quiet
                userId={artist.userId}
                followed={following}
                busy={feedback.followPending(artist.userId)}
                onToggle={toggleFollow}
              />
            )}
            {subscription && <LibraryChip subscription={subscription} />}
          </div>
        </div>
        <div className="pw-artist-bar-end">
          <Segmented<Kind>
            label={t("browse.artistKind")}
            value={kind}
            onChange={setKind}
            options={[
              { value: "illust", label: t("browse.illust") },
              { value: "manga", label: t("browse.manga") },
            ]}
          />
          <Tip label={t("browse.openOnPixiv")}>
            <a
              className="k-icon-btn"
              href={`https://www.pixiv.net/users/${encodeURIComponent(artist.userId)}`}
              target="_blank"
              rel="noreferrer"
              aria-label={t("browse.openOnPixiv")}
            >
              <ExternalLink size={18} aria-hidden="true" />
            </a>
          </Tip>
          {(canFollow || subscription) && (
            <ArtistBarMenu
              artist={artist}
              following={canFollow ? following : null}
              busy={!!feedback?.followPending(artist.userId)}
              subscription={subscription ?? null}
              onFollow={toggleFollow}
            />
          )}
        </div>
      </PageSubbar>
      <FeedView
        feed={{ kind: "artist", userId: artist.userId, manga: kind === "manga" }}
        safe={safe}
        collecting={collecting}
      />
    </>
  );
}

/** 头像；没有头像（从订阅名单或作品进来）或读不出来时是名字的第一个字。 */
function ArtistAvatar({ artist }: { artist: ArtistHead }) {
  const src = artist.avatar ? pixivImageSrc(artist.avatar) : "";
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="pw-artist-avatar" aria-hidden="true">
      {src && failed !== src ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(src)} />
      ) : (
        Array.from(artist.name.trim())[0]?.toUpperCase()
      )}
    </span>
  );
}

/** 窄时的“⋯”：关注与收进哪个库。宽时它藏起来，两样直接摆在名字旁边。 */
function ArtistBarMenu({
  artist,
  following,
  busy,
  subscription,
  onFollow,
}: {
  artist: Artist;
  following: boolean | null;
  busy: boolean;
  subscription: Subscription | null;
  onFollow: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const { writing } = useFollowState(artist.userId, following ?? false, busy);
  const { options } = useLibraryOptions();
  const change = useLibraryChange(() => (subscription ? [subscription] : []));
  const library = subscription && options.find((o) => o.value === subscription.libraryId)?.label;
  const label = t("browse.artistMore", { name: artist.name });
  return (
    <>
      <Menu.Root>
        <Menu.Trigger className="k-icon-btn pw-artist-bar-more" aria-label={label}>
          <MoreHorizontal size={18} aria-hidden="true" />
        </Menu.Trigger>
        <MenuPopup label={label} align="end">
          {following !== null && (
            <MenuCheckboxItem checked={following} disabled={writing} onCheckedChange={onFollow}>
              {t("browse.follow")}
            </MenuCheckboxItem>
          )}
          {subscription && (
            <MenuSubmenu
              icon={<FolderInput size={14} />}
              label={t("browse.changeLibrary")}
              meta={library ?? t("browse.savesIntoMissing")}
            >
              <LibraryChoices current={subscription.libraryId} onPick={change.pick} onCreate={change.create} />
            </MenuSubmenu>
          )}
        </MenuPopup>
      </Menu.Root>
      {change.dialog}
    </>
  );
}
