import { useState, useSyncExternalStore } from "react";
import { ArrowLeft, ExternalLink, MoreHorizontal, SlidersHorizontal } from "lucide-react";
import type { Artist } from "../../../src/bindings/Artist";
import type { Subscription } from "../../../src/bindings/Subscription";
import { Menu, MenuItem, MenuPopup, MenuSeparator } from "../../../src/ui/Menu";
import { Segmented } from "../../../src/ui/Segmented";
import { Tip } from "../../../src/ui/Tip";
import { protoPximgUrl } from "./artwork";
import { protoStore } from "./store";
import { ProtoLibraryChip } from "./Subbars";

/**
 * 卷首画师名片：嵌入画师瀑布流顶部，随页面向下滚走自然退场。
 * 承接低频关注、收进图库与外链管理，释放窗口顶部边缘。
 */
export function ArtistHeroCard({
  artist,
  kind,
  onKind,
  onBack,
  onOpenSettings,
}: {
  artist: Artist;
  kind: "illust" | "manga";
  onKind: (next: "illust" | "manga") => void;
  onBack: () => void;
  onOpenSettings: (sub: Subscription) => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const artistState = snap.artists.get(artist.userId);
  const followed = artistState?.followed ?? false;
  const bio = artistState?.bio ?? "";
  const avatarSrc = artistState?.avatarUrl ? protoPximgUrl(artistState.avatarUrl) : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const subscription = snap.subscriptions.find(
    (s) => s.target.kind === "pixivArtist" && s.target.userId === artist.userId,
  );
  const showAvatarImg = avatarSrc !== null && failedSrc !== avatarSrc;

  return (
    <section
      className="p737-artist-hero"
      aria-label={`画师 ${artist.name}`}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="p737-artist-hero-identity">
        <button type="button" className="k-btn is-sm" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" />
          <span className="k-label">画师名录</span>
        </button>

        <div className="p737-artist-hero-avatar" aria-hidden="true">
          {showAvatarImg ? (
            <img
              src={avatarSrc}
              alt=""
              draggable={false}
              onError={() => setFailedSrc(avatarSrc)}
            />
          ) : (
            <span>{artist.name.slice(0, 1).toUpperCase()}</span>
          )}
        </div>

        <div className="p737-artist-hero-meta">
          <h2 className="k-title p737-artist-hero-name">{artist.name}</h2>
          {bio && <p className="k-description p737-artist-hero-bio">{bio}</p>}
        </div>
      </div>

      <div className="p737-artist-hero-actions">
        <Segmented<"illust" | "manga">
          label="作品类型"
          value={kind}
          onChange={onKind}
          options={[
            { value: "illust", label: "插画" },
            { value: "manga", label: "漫画" },
          ]}
        />

        <button
          type="button"
          className={`k-btn is-sm${followed ? "" : " is-primary"}`}
          onClick={() => void protoStore.toggleFollowArtist(artist.userId, !followed)}
        >
          <span className="k-label">{followed ? "已关注" : "关注"}</span>
        </button>

        {subscription && (
          <ProtoLibraryChip
            libraryId={subscription.libraryId}
            onPick={(libId, libName) => protoStore.setSubscriptionsLibrary([subscription.id], libId, libName)}
          />
        )}

        <Tip label="在 pixiv 打开画师主页">
          <a
            className="k-icon-btn is-sm"
            href={`https://www.pixiv.net/users/${encodeURIComponent(artist.userId)}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="在 pixiv 打开画师主页"
          >
            <ExternalLink size={15} aria-hidden="true" />
          </a>
        </Tip>

        {subscription && (
          <Menu.Root>
            <Menu.Trigger className="k-icon-btn is-sm" aria-label={`更多操作：${artist.name}`}>
              <MoreHorizontal size={15} aria-hidden="true" />
            </Menu.Trigger>
            <MenuPopup label={`更多操作：${artist.name}`} align="end">
              <MenuItem icon={<SlidersHorizontal size={14} />} onClick={() => onOpenSettings(subscription)}>
                收取范围…
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => protoStore.unsubscribeKeepFollow(subscription.id)}>
                取消订阅（pixiv 上仍关注）
              </MenuItem>
            </MenuPopup>
          </Menu.Root>
        )}
      </div>
    </section>
  );
}
