import { ArrowLeft, ExternalLink, FolderInput, MoreHorizontal, Sliders } from "kubai-icons-react/line";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ArtistDetail } from "../bindings/ArtistDetail";
import type { Subscription } from "../bindings/Subscription";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { useLibraryOptions } from "../subscriptions/artistOptions";
import { useWidth } from "../shell/paneFit";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuSeparator, MenuSubmenu } from "../ui/Menu";
import { Segmented } from "../ui/Segmented";
import { Tip } from "../ui/Tip";
import type { ArtistHead } from "./ArtistsView";
import { FollowButton, useFollowState } from "./FollowButton";
import { LibraryChip, LibraryChoices, useLibraryChange } from "./LibraryMenu";
import { useFeedbackContext } from "./useFeedback";
import { useSubscriptionsContext } from "./useSubscriptions";

export type ArtistWorkKind = "illust" | "manga";

/**
 * 单画师页卷首名片（#957）：挂在作品墙的墙头插槽里，随瀑布流一起滚出视口。窄时先把关注与选库收进“⋯”，
 * 再收起 bio 与头像，最窄时“在 pixiv 打开”也进菜单，名字至少露出开头。
 */
export function ArtistHeroCard({
  artist,
  profile,
  kind,
  onKind,
  onBack,
  onSettings,
}: {
  artist: ArtistHead;
  /** 还没读到或读取失败时为空；名片先用进入画师页时带来的名字与头像。 */
  profile: ArtistDetail | null;
  kind: ArtistWorkKind;
  onKind: (kind: ArtistWorkKind) => void;
  onBack: () => void;
  onSettings?: (subscription: Subscription) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const [hero, setHero] = useState<HTMLElement | null>(null);
  const fit = heroFit(useWidth(hero));
  const feedback = useFeedbackContext();
  const subs = useSubscriptionsContext();
  const subscription = subs?.artist(artist.userId);
  const following = feedback?.followed(artist.userId) ?? null;
  const canFollow = Boolean(feedback) && following !== null;
  const summary = profile?.artist;
  const name = summary?.name ?? artist.name;
  const avatar = summary?.avatar ?? artist.avatar ?? null;
  const shownArtist = { userId: artist.userId, name };
  const busy = feedback?.followPending(artist.userId) === true;
  const toggleFollow = () => void (following !== null && feedback?.setFollow(shownArtist, !following));
  const userUrl = `https://www.pixiv.net/users/${encodeURIComponent(artist.userId)}`;
  const collapsedFollow = fit !== "wide" && canFollow;
  const collapsedLibrary = fit !== "wide" && Boolean(subscription);
  const collapsedOpen = fit === "tiny";
  const menu = collapsedFollow || collapsedLibrary || collapsedOpen || Boolean(subscription);
  const bio = profile?.bio?.trim() ?? "";
  return (
    <section ref={setHero} className="pw-artist-hero" data-fit={fit} aria-label={t("browse.artistHero", { name })}>
      <div className="pw-artist-hero-main">
        <button type="button" className="k-btn is-sm is-quiet pw-artist-back" onClick={onBack}>
          <ArrowLeft size={16} strokeWidth={1.75} trigger="parent" />
          {t("browse.allArtists")}
        </button>
        {fit !== "narrow" && fit !== "tiny" && <HeroAvatar name={name} avatar={avatar} />}
        <div className="pw-artist-hero-meta">
          <h2 className="k-title k-name pw-artist-hero-name">{name}</h2>
          {fit === "wide" && bio && (
            <Tip label={bio} side="bottom" align="start">
              <p className="k-description is-body pw-artist-hero-bio" tabIndex={0}>
                {bio}
              </p>
            </Tip>
          )}
        </div>
      </div>
      <div className="pw-artist-hero-actions">
        <Segmented<ArtistWorkKind>
          label={t("browse.artistKind")}
          value={kind}
          onChange={onKind}
          options={[
            { value: "illust", label: t("browse.illust") },
            { value: "manga", label: t("browse.manga") },
          ]}
        />
        {fit === "wide" && feedback && following !== null && (
          <FollowButton quiet userId={artist.userId} followed={following} busy={busy} onToggle={toggleFollow} />
        )}
        {fit === "wide" && subscription && <LibraryChip subscription={subscription} />}
        {fit !== "tiny" && (
          <Tip label={t("browse.openOnPixiv")}>
            <a
              className="k-icon-btn"
              data-kubai-trigger
              href={userUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={t("browse.openOnPixiv")}
            >
              <ExternalLink size={18} strokeWidth={1.75} trigger="parent" />
            </a>
          </Tip>
        )}
        {menu && (
          <HeroMenu
            artist={shownArtist}
            following={canFollow ? following : null}
            busy={busy}
            subscription={subscription ?? null}
            openUrl={collapsedOpen ? userUrl : null}
            collapsedFollow={collapsedFollow}
            collapsedLibrary={collapsedLibrary}
            onFollow={toggleFollow}
            onSettings={onSettings}
          />
        )}
      </div>
    </section>
  );
}

/** 卷首自己的宽度分档；还没量到时按宽的摆。 */
type HeroFit = "wide" | "compact" | "narrow" | "tiny";

function heroFit(width: number): HeroFit {
  if (width === 0 || width > 720) return "wide";
  if (width > 380) return "compact";
  return width > 300 ? "narrow" : "tiny";
}

/** 44 px 头像；pixiv 头像读不出来时是名字的第一个字。 */
function HeroAvatar({ name, avatar }: { name: string; avatar: string | null | undefined }) {
  const src = avatar ? pixivImageSrc(avatar) : null;
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="pw-artist-hero-avatar" aria-hidden="true">
      {src && failed !== src ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(src)} />
      ) : (
        Array.from(name.trim())[0]?.toUpperCase()
      )}
    </span>
  );
}

/** 卷首的“⋯”：窄时收起的关注与选库、收取范围，以及保留 pixiv 关注的取消订阅。 */
function HeroMenu({
  artist,
  following,
  busy,
  subscription,
  openUrl,
  collapsedFollow,
  collapsedLibrary,
  onFollow,
  onSettings,
}: {
  artist: { userId: string; name: string };
  following: boolean | null;
  busy: boolean;
  subscription: Subscription | null;
  openUrl: string | null;
  collapsedFollow: boolean;
  collapsedLibrary: boolean;
  onFollow: () => void;
  onSettings?: (subscription: Subscription) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const subs = useSubscriptionsContext();
  const { writing } = useFollowState(artist.userId, following ?? false, busy);
  const { allOptions } = useLibraryOptions();
  const change = useLibraryChange(() => (subscription ? [subscription] : []));
  const library = subscription && allOptions.find((o) => o.value === subscription.libraryId)?.label;
  const label = t("browse.artistMore", { name: artist.name });
  return (
    <>
      <Menu.Root>
        <Menu.Trigger className="k-icon-btn" data-kubai-trigger aria-label={label}>
          <MoreHorizontal size={18} strokeWidth={1.75} trigger="parent" />
        </Menu.Trigger>
        <MenuPopup label={label} align="end">
          {following !== null && collapsedFollow && (
            <MenuCheckboxItem checked={following} disabled={writing} onCheckedChange={onFollow}>
              {t("browse.follow")}
            </MenuCheckboxItem>
          )}
          {subscription && collapsedLibrary && (
            <MenuSubmenu
              icon={<FolderInput size={14} strokeWidth={1.75} trigger="none" />}
              label={t("browse.changeLibrary")}
              meta={library ?? t("browse.savesIntoMissing")}
            >
              <LibraryChoices current={subscription.libraryId} onPick={change.pick} onCreate={change.create} />
            </MenuSubmenu>
          )}
          {openUrl && (
            <MenuItem
              data-kubai-trigger
              icon={<ExternalLink size={14} strokeWidth={1.75} trigger="parent" />}
              onClick={() => window.open(openUrl, "_blank", "noreferrer")}
            >
              {t("browse.openOnPixiv")}
            </MenuItem>
          )}
          {subscription && onSettings && (
            <MenuItem
              icon={<Sliders size={14} strokeWidth={1.75} trigger="parent" />}
              onClick={() => onSettings(subscription)}
            >
              {t("browse.collectRange")}
            </MenuItem>
          )}
          {subscription && <MenuSeparator />}
          {subscription && (
            <MenuItem disabled={writing} onClick={() => void subs?.unsubscribe(subscription, true)}>
              {t("browse.unsubscribeKeepFollow")}
            </MenuItem>
          )}
        </MenuPopup>
      </Menu.Root>
      {change.dialog}
    </>
  );
}
