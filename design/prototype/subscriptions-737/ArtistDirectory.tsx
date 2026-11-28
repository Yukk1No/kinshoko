import { useState, useSyncExternalStore, type CSSProperties } from "react";
import { FolderInput, MoreHorizontal, SlidersHorizontal, UserMinus } from "lucide-react";
import type { Artist } from "../../../src/bindings/Artist";
import type { Subscription } from "../../../src/bindings/Subscription";
import { CreateLibraryDialog, type CreatedLibrary } from "../../../src/library/CreateLibrary";
import { libraryPathHint } from "../../../src/library/library-path";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuSubmenu } from "../../../src/ui/Menu";
import { Tip } from "../../../src/ui/Tip";
import { WarnIcon } from "../../../src/ui/WarnIcon";
import { TARGET } from "../../../src/wall/wallShared";
import { protoPximgUrl } from "./artwork";
import { protoStore } from "./store";
import { ProtoLibraryChoices } from "./Subbars";

export function ArtistDirectory({
  safe,
  filter,
  onSelectArtist,
  onClearFilter,
  onOpenSettings,
}: {
  safe: boolean;
  filter: string;
  onSelectArtist: (artist: Artist) => void;
  onClearFilter: () => void;
  onOpenSettings: (sub: Subscription) => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const [creatingForSub, setCreatingForSub] = useState<string | null>(null);
  const query = filter.trim().toLowerCase();

  const artistSubs = snap.subscriptions.filter((s) => s.target.kind === "pixivArtist");
  const allRoots = snap.libraries.map((l) => l.root);
  const libCounts = new Map<string, number>();
  for (const l of snap.libraries) libCounts.set(l.name, (libCounts.get(l.name) ?? 0) + 1);

  const visibleSubs = artistSubs.filter((sub) => {
    if (!query) return true;
    const uid = sub.target.kind === "pixivArtist" ? sub.target.userId : "";
    return sub.name.toLowerCase().includes(query) || uid.toLowerCase().includes(query);
  });

  const goneMatches = snap.goneSubscriptions.filter((sub) => {
    if (sub.target.kind !== "pixivArtist") return false;
    if (!query) return true;
    return sub.name.toLowerCase().includes(query) || sub.target.userId.toLowerCase().includes(query);
  });

  const worksList = [...snap.works.values()];

  return (
    <div className="pw-results">
      {visibleSubs.length === 0 && goneMatches.length === 0 ? (
        <div className="pw-status pw-filter-empty">
          <p className="k-description">没有找到名字含「{filter}」的已订阅画师</p>
          <button type="button" className="k-btn is-sm" onClick={onClearFilter}>
            显示全部画师
          </button>
        </div>
      ) : (
        <ul
          className="pw-artists"
          aria-label="画师列表"
          style={{ "--pw-column": `${TARGET}px` } as CSSProperties}
        >
          {visibleSubs.map((sub) => {
            const uid = sub.target.kind === "pixivArtist" ? sub.target.userId : "";
            const artist = snap.artists.get(uid);
            const artistObj: Artist = { userId: uid, name: artist?.name ?? sub.name };
            const lib = snap.libraries.find((l) => l.id === sub.libraryId);
            const duplicate = lib ? (libCounts.get(lib.name) ?? 0) > 1 : false;
            const libLabel = lib
              ? duplicate
                ? `${lib.name}（${libraryPathHint(lib.root, allRoots)}）`
                : lib.name
              : "原图库不在了";
            const artistWorks = worksList.filter((w) => w.artistId === uid && !(safe && w.explicit)).slice(0, 4);

            return (
              <li key={sub.id} className="pw-artist-cell">
                <button
                  type="button"
                  className="pw-artist-cover"
                  aria-label={`查看 ${artistObj.name} 的作品`}
                  onClick={() => onSelectArtist(artistObj)}
                >
                  {Array.from({ length: 4 }, (_, i) => {
                    const work = artistWorks[i];
                    const src = work ? protoPximgUrl(`https://i.pximg.net/proto/work/${work.id}/0`) : null;
                    return (
                      <span key={i} className="pw-artist-thumb">
                        {src && <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />}
                      </span>
                    );
                  })}
                </button>

                <div className="pw-artist-meta">
                  <button
                    type="button"
                    className="pw-artist-name k-name"
                    onClick={() => onSelectArtist(artistObj)}
                  >
                    {artistObj.name}
                  </button>
                  {sub.lastError ? (
                    <Tip label="上次检查遇到 pixiv 请求频率限制（429），已自动顺延重试">
                      <span className="k-list-desc is-warn pw-artist-warn" tabIndex={0}>
                        <WarnIcon />
                        上次检查未完成
                      </span>
                    </Tip>
                  ) : (
                    <span className="k-description">
                      {artistWorks.length > 0 ? `${artistWorks.length} 件可见新作` : "暂无新作"}
                    </span>
                  )}
                </div>

                <div className="pw-artist-foot">
                  <span className={`k-description pw-artist-library${!lib || lib.unavailable ? " p737-warn-inline" : ""}`}>
                    {!lib || lib.unavailable ? (
                      <>
                        <WarnIcon />
                        <span>{lib ? `「${lib.name}」未打开` : "原图库不在了"}</span>
                      </>
                    ) : (
                      <>
                        <span>收进</span>
                        <span className="k-name">{libLabel}</span>
                      </>
                    )}
                  </span>

                  <Menu.Root>
                    <Menu.Trigger className="k-icon-btn is-sm pw-artist-more" aria-label={`画师选项：${artistObj.name}`}>
                      <MoreHorizontal size={15} aria-hidden="true" />
                    </Menu.Trigger>
                    <MenuPopup label={`画师选项：${artistObj.name}`} align="end">
                      <MenuSubmenu icon={<FolderInput size={14} />} label="换个图库" meta={lib?.name}>
                        <ProtoLibraryChoices
                          currentLibraryId={sub.libraryId}
                          onPick={(id) => protoStore.setSubscriptionsLibrary([sub.id], id)}
                          onCreate={() => setCreatingForSub(sub.id)}
                        />
                      </MenuSubmenu>
                      <MenuItem icon={<SlidersHorizontal size={14} />} onClick={() => onOpenSettings(sub)}>
                        收取范围…
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem onClick={() => protoStore.unsubscribeKeepFollow(sub.id)}>
                        取消订阅（pixiv 上仍关注）
                      </MenuItem>
                      <MenuItem
                        icon={<UserMinus size={14} />}
                        danger
                        onClick={() => void protoStore.toggleFollowArtist(uid, false)}
                      >
                        取消关注
                      </MenuItem>
                    </MenuPopup>
                  </Menu.Root>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {goneMatches.length > 0 && (
        <ul className="pw-gone-matches" aria-label="已取消订阅的画师">
          {goneMatches.map((sub) => (
            <li key={sub.id} className="p737-gone-row">
              <span className="k-description">{sub.name}（已取消订阅）</span>
              <button
                type="button"
                className="k-btn is-sm"
                onClick={() => protoStore.restoreSubscriptions([sub])}
              >
                重新订阅
              </button>
            </li>
          ))}
        </ul>
      )}

      {creatingForSub && (
        <CreateLibraryDialog
          opens
          onClose={() => setCreatingForSub(null)}
          onCreated={(created: CreatedLibrary) => {
            const subId = creatingForSub;
            setCreatingForSub(null);
            protoStore.setSubscriptionsLibrary([subId], created.id, created.name);
          }}
        />
      )}
    </div>
  );
}
