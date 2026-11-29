import { ArrowLeft, ExternalLink, FolderInput, MoreHorizontal } from "kubai-icons-react/line";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { useLibraryOptions } from "../subscriptions/artistOptions";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuSubmenu } from "../ui/Menu";
import { useWidth } from "../shell/paneFit";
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
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const fit = barFit(useWidth(bar));
  const userUrl = `https://www.pixiv.net/users/${encodeURIComponent(artist.userId)}`;
  return (
    <>
      {/*
       * 两组（#736）：左边返回、身份与安静的关注状态，右边作品类型与在 pixiv 打开。顶栏变窄（详情面板打开、窗口窄或
       * 界面放大）时先把关注与收进哪个库收进“⋯”，再去掉头像，最窄时连在 pixiv 打开也收进去，好让名字至少露出开头。
       */}
      <PageSubbar ref={setBar} className="pw-subbar pw-artist-bar" data-fit={fit}>
        <div className="pw-artist-bar-start">
          <Tip label={t("browse.allArtists")}>
            <button
              type="button"
              className="k-icon-btn"
              data-kubai-trigger
              aria-label={t("browse.allArtists")}
              onClick={onBack}
            >
              <ArrowLeft size={18} strokeWidth={1.75} trigger="parent" />
            </button>
          </Tip>
          {fit !== "narrow" && fit !== "tiny" && <ArtistAvatar artist={artist} />}
          <h2 className="k-title k-name">{artist.name}</h2>
          {fit === "wide" && feedback && following !== null && (
            <FollowButton
              quiet
              userId={artist.userId}
              followed={following}
              busy={feedback.followPending(artist.userId)}
              onToggle={toggleFollow}
            />
          )}
          {fit === "wide" && subscription && <LibraryChip subscription={subscription} />}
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
          {fit !== "wide" && (canFollow || subscription || fit === "tiny") && (
            <ArtistBarMenu
              artist={artist}
              following={canFollow ? following : null}
              busy={!!feedback?.followPending(artist.userId)}
              subscription={subscription ?? null}
              openUrl={fit === "tiny" ? userUrl : null}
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

/**
 * 画师页顶栏放得下什么（宽度含左右内边距）：`wide` 全摆出来；`compact` 关注与收进哪个库收进“⋯”；`narrow` 再去掉头像；
 * `tiny`（最小窗口里打开详情面板，或界面放大到 200%）在 pixiv 打开也收进“⋯”。还没量到宽度时按宽的摆。
 */
type BarFit = "wide" | "compact" | "narrow" | "tiny";

function barFit(width: number): BarFit {
  if (width === 0 || width > 720) return "wide";
  if (width > 380) return "compact";
  return width > 300 ? "narrow" : "tiny";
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

/** 窄时的“⋯”：关注与收进哪个库，最窄时还有在 pixiv 打开。宽时没有它，这几样直接摆在顶栏上。 */
function ArtistBarMenu({
  artist,
  following,
  busy,
  subscription,
  openUrl,
  onFollow,
}: {
  artist: Artist;
  following: boolean | null;
  busy: boolean;
  subscription: Subscription | null;
  /** 最窄时“在 pixiv 打开”也在菜单里。 */
  openUrl: string | null;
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
        <Menu.Trigger className="k-icon-btn" data-kubai-trigger aria-label={label}>
          <MoreHorizontal size={18} strokeWidth={1.75} trigger="parent" />
        </Menu.Trigger>
        <MenuPopup label={label} align="end">
          {following !== null && (
            <MenuCheckboxItem checked={following} disabled={writing} onCheckedChange={onFollow}>
              {t("browse.follow")}
            </MenuCheckboxItem>
          )}
          {subscription && (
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
        </MenuPopup>
      </Menu.Root>
      {change.dialog}
    </>
  );
}
