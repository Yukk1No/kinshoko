import { ExternalLink, FolderInput, MoreHorizontal, Plus, Sliders, UserMinus, UserPlus } from "kubai-icons-react/line";
import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ArtistDetail } from "../bindings/ArtistDetail";
import type { Subscription } from "../bindings/Subscription";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { pixivArtistKey } from "../subscriptions/pixivArtistId";
import { useWidth } from "../shell/paneFit";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { Segmented } from "../ui/Segmented";
import { Tip } from "../ui/Tip";
import type { ArtistHead } from "./ArtistsView";
import { FollowButton, useFollowState } from "./FollowButton";
import { LibraryPicker, useLibraryHandoff, useLibraryRows } from "./compass/libraries";
import { LibraryChip, useLibraryChange } from "./LibraryMenu";
import { useFeedbackContext } from "./useFeedback";
import { useSubscriptionsContext } from "./useSubscriptions";
import type { ArtistDirectoryControl } from "./useArtistDirectoryControl";

export type ArtistWorkKind = "illust" | "manga";

/**
 * 单画师页卷首名片（#957，订阅页补充件 §2.4）：挂在作品墙的墙头插槽里，随瀑布流一起滚出视口。返回不在名片里：
 * 左上的岛与 Dock 上的 ← 管返回。订阅与关注各是一个按钮（D3）：没订阅时是“订阅”，订阅了换成收进哪个库；
 * 关注只写 pixiv。窄时先把关注与选库收进“⋯”，再收起 bio、头像与“订阅”，最窄时“在 pixiv 打开”也进菜单。
 * 名片在不在顶行下面看得见，交给 `onShown`：左上的岛按它换样子。
 */
export function ArtistHeroCard({
  artist,
  profile,
  kind,
  onKind,
  onShown,
  onSettings,
  directoryControl,
}: {
  artist: ArtistHead;
  /** 还没读到或读取失败时为空；名片先用进入画师页时带来的名字与头像。 */
  profile: ArtistDetail | null;
  kind: ArtistWorkKind;
  onKind: (kind: ArtistWorkKind) => void;
  /** 名片还露在顶行下面（真），或整张滚到了顶行后面（假）。卸下时回到真。 */
  onShown?: (shown: boolean) => void;
  onSettings?: (subscription: Subscription) => void;
  directoryControl?: ArtistDirectoryControl;
}) {
  const { t } = useTranslation("subscriptions");
  const [hero, setHero] = useState<HTMLElement | null>(null);
  const fit = heroFit(useWidth(hero));
  useHeroShown(hero, onShown);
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
  // 名片上“订阅”就在关注旁边（窄时一起收进“⋯”），关注成功不再弹带“订阅”的轻提示；写失败仍说明。
  const toggleFollow = () =>
    void (following !== null && feedback?.setFollow(shownArtist, !following, { suggestSubscribe: false }));
  const canSubscribe = Boolean(subs) && !subscription;
  const subscribing =
    !subs?.ready ||
    (directoryControl
      ? directoryControl.pending(pixivArtistKey(artist.userId))
      : !!subs?.pending(pixivArtistKey(artist.userId)));
  const subscribe = () =>
    void (
      directoryControl?.subscribeRows([shownArtist], { notify: true }) ??
      subs?.subscribeArtist(shownArtist, undefined, { notify: true })
    );
  const userUrl = `https://www.pixiv.net/users/${encodeURIComponent(artist.userId)}`;
  const collapsedFollow = fit !== "wide" && canFollow;
  const collapsedLibrary = fit !== "wide" && Boolean(subscription);
  const collapsedSubscribe = (fit === "narrow" || fit === "tiny") && canSubscribe;
  const collapsedOpen = fit === "tiny";
  const menu = collapsedFollow || collapsedLibrary || collapsedSubscribe || collapsedOpen || Boolean(subscription);
  const bio = profile?.bio?.trim() ?? "";
  return (
    <section ref={setHero} className="pw-artist-hero" data-fit={fit} aria-label={t("browse.artistHero", { name })}>
      <div className="pw-artist-hero-main">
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
        {canSubscribe && !collapsedSubscribe && (
          <button type="button" className="k-btn is-sm" disabled={subscribing} onClick={subscribe}>
            {t("browse.subscribe")}
          </button>
        )}
        {fit === "wide" && subscription && <LibraryChip subscription={subscription} />}
        {fit === "wide" && feedback && following !== null && (
          <FollowButton quiet followed={following} busy={busy} onToggle={toggleFollow} />
        )}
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
            onSubscribe={collapsedSubscribe ? subscribe : null}
            subscribing={subscribing}
            onFollow={toggleFollow}
            onSettings={onSettings}
            directoryControl={directoryControl}
          />
        )}
      </div>
    </section>
  );
}

/** 名片是否还露在顶行下面：以作品墙为根、去掉顶部留白（顶行）看交叉。 */
function useHeroShown(hero: HTMLElement | null, onShown?: (shown: boolean) => void) {
  const report = useEffectEvent((shown: boolean) => onShown?.(shown));
  useEffect(() => {
    if (!hero) return;
    const root = hero.closest<HTMLElement>(".pw-wall");
    const top = root ? Number.parseFloat(getComputedStyle(root).paddingTop) || 0 : 0;
    const observer = new IntersectionObserver((entries) => report(entries.at(-1)?.isIntersecting ?? true), {
      root,
      rootMargin: `-${top}px 0px 0px 0px`,
    });
    observer.observe(hero);
    return () => {
      observer.disconnect();
      report(true);
    };
  }, [hero]);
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

/** 卷首的“⋯”：窄时收起的订阅、关注与选库，收取范围，以及取消订阅（不动 pixiv 上的关注）。 */
function HeroMenu({
  artist,
  following,
  busy,
  subscription,
  openUrl,
  collapsedFollow,
  collapsedLibrary,
  onSubscribe,
  subscribing,
  onFollow,
  onSettings,
  directoryControl,
}: {
  artist: { userId: string; name: string };
  following: boolean | null;
  busy: boolean;
  subscription: Subscription | null;
  openUrl: string | null;
  collapsedFollow: boolean;
  collapsedLibrary: boolean;
  /** 窄时收进菜单的“订阅”；不收时为空。 */
  onSubscribe: (() => void) | null;
  subscribing: boolean;
  onFollow: () => void;
  onSettings?: (subscription: Subscription) => void;
  directoryControl?: ArtistDirectoryControl;
}) {
  const { t } = useTranslation("subscriptions");
  const subs = useSubscriptionsContext();
  const { writing } = useFollowState(following ?? false, busy);
  const { name: library, state } = useLibraryRows(subscription?.libraryId ?? null);
  const handoff = useLibraryHandoff();
  const change = useLibraryChange(() => (subscription ? [subscription] : []));
  const label = t("browse.artistMore", { name: artist.name });
  return (
    <>
      <Menu.Root onOpenChange={handoff.onMenuOpenChange}>
        <Menu.Trigger ref={handoff.trigger} className="k-icon-btn" data-kubai-trigger aria-label={label}>
          <MoreHorizontal size={18} strokeWidth={1.75} trigger="parent" />
        </Menu.Trigger>
        <MenuPopup label={label} align="end" finalFocus={handoff.finalFocus}>
          {onSubscribe && (
            <MenuItem
              icon={<Plus size={14} strokeWidth={1.75} trigger="parent" />}
              disabled={subscribing}
              onClick={onSubscribe}
            >
              {t("browse.subscribe")}
            </MenuItem>
          )}
          {following !== null && collapsedFollow && (
            <MenuCheckboxItem
              icon={<UserPlus size={14} strokeWidth={1.75} trigger="parent" />}
              checked={following}
              disabled={writing}
              onCheckedChange={onFollow}
            >
              {t("browse.follow")}
            </MenuCheckboxItem>
          )}
          {subscription && collapsedLibrary && (
            <MenuItem
              icon={<FolderInput size={14} strokeWidth={1.75} trigger="parent" />}
              className="has-meta"
              onClick={handoff.show}
            >
              {t("browse.changeLibrary")}
              <span className="k-item-meta">{state === "missing" ? t("browse.savesIntoMissing") : library}</span>
            </MenuItem>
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
            <MenuItem
              icon={<UserMinus size={14} strokeWidth={1.75} trigger="parent" />}
              disabled={!!subs?.pending(subscription.id)}
              onClick={() =>
                void (
                  directoryControl?.unsubscribeArtist(artist.userId, { notify: true }) ??
                  subs?.unsubscribe(subscription, true)
                )
              }
            >
              {t("browse.unsubscribe")}
            </MenuItem>
          )}
        </MenuPopup>
      </Menu.Root>
      {subscription && collapsedLibrary && (
        <LibraryPicker
          open={handoff.open}
          anchor={handoff.trigger.current}
          align="end"
          current={subscription.libraryId}
          disabled={!!subs?.pending("library")}
          onPick={change.pick}
          onCreate={change.create}
          onClose={handoff.close}
        />
      )}
      {change.dialog}
    </>
  );
}
