import { useMemo, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ChevronDown, ExternalLink, FolderPlus, MoreHorizontal, SlidersHorizontal } from "lucide-react";
import type { Artist } from "../../../src/bindings/Artist";
import type { RankingPeriod } from "../../../src/bindings/RankingPeriod";
import type { Subscription } from "../../../src/bindings/Subscription";
import { CreateLibraryDialog, type CreatedLibrary } from "../../../src/library/CreateLibrary";
import { libraryPathHint } from "../../../src/library/library-path";
import { Menu, MenuItem, MenuPopup, MenuRadioItem, MenuSeparator } from "../../../src/ui/Menu";
import { PageSubbar } from "../../../src/ui/PageFrame";
import { Segmented } from "../../../src/ui/Segmented";
import { Switch } from "../../../src/ui/Switch";
import { Tip } from "../../../src/ui/Tip";
import { WarnIcon } from "../../../src/ui/WarnIcon";
import { protoStore } from "./store";

export function useLibraryMenuEntries() {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  return useMemo(() => {
    const roots = snap.libraries.map((l) => l.root);
    const counts = new Map<string, number>();
    for (const l of snap.libraries) counts.set(l.name, (counts.get(l.name) ?? 0) + 1);
    return snap.libraries.map((l) => ({
      library: l,
      duplicate: (counts.get(l.name) ?? 0) > 1,
      pathHint: libraryPathHint(l.root, roots),
    }));
  }, [snap.libraries]);
}

export function ProtoLibraryChoices({
  currentLibraryId,
  onPick,
  onCreate,
}: {
  currentLibraryId: string | null;
  onPick: (libraryId: string, newLibName?: string) => void;
  onCreate: () => void;
}) {
  const entries = useLibraryMenuEntries();
  return (
    <>
      <Menu.RadioGroup value={currentLibraryId ?? ""} onValueChange={(v) => onPick(String(v))}>
        {entries.map(({ library, duplicate, pathHint }) => (
          <MenuRadioItem
            key={library.id}
            value={library.id}
            disabled={library.unavailable}
            meta={
              library.unavailable
                ? `${pathHint}  未打开`
                : duplicate
                  ? pathHint
                  : undefined
            }
          >
            {library.name}
          </MenuRadioItem>
        ))}
      </Menu.RadioGroup>
      <MenuSeparator />
      <MenuItem icon={<FolderPlus size={14} />} onClick={onCreate}>
        新建图库…
      </MenuItem>
    </>
  );
}

/** #739：所有持续自动订阅（画师、榜单、我的收藏）仅选图库根，并支持同名消歧、离线提示与末尾「新建图库…」。 */
export function ProtoLibraryChip({
  libraryId,
  onPick,
}: {
  libraryId: string;
  onPick: (libraryId: string, newLibName?: string) => void;
}) {
  const entries = useLibraryMenuEntries();
  const [creating, setCreating] = useState(false);
  const entry = entries.find((e) => e.library.id === libraryId);
  const offline = !entry || entry.library.unavailable;
  const label = entry ? entry.library.name : "原图库不在了";

  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          className={`k-btn is-sm pw-library-chip${offline ? " p737-chip-offline" : ""}`}
          aria-label={`更改自动收进的图库：当前 ${label}`}
        >
          {offline ? (
            <>
              <WarnIcon />
              <span className="k-label">{entry ? `${entry.library.name}（离线）` : "原图库不在了"}</span>
            </>
          ) : (
            <>
              <span className="k-label">收进</span>
              <span className="k-name">「{entry.library.name}」</span>
            </>
          )}
          <ChevronDown size={14} aria-hidden="true" />
        </Menu.Trigger>
        <MenuPopup label="自动订阅收进哪个图库" width={280}>
          <ProtoLibraryChoices
            currentLibraryId={libraryId}
            onPick={(id) => onPick(id)}
            onCreate={() => setCreating(true)}
          />
        </MenuPopup>
      </Menu.Root>
      {creating && (
        <CreateLibraryDialog
          opens
          onClose={() => setCreating(false)}
          onCreated={(created: CreatedLibrary) => {
            setCreating(false);
            onPick(created.id, created.name);
          }}
        />
      )}
    </>
  );
}

export function RankingSubbar({
  period,
  onPeriod,
}: {
  period: RankingPeriod;
  onPeriod: (next: RankingPeriod) => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const sub = snap.subscriptions.find(
    (s) => s.target.kind === "pixivRanking" && s.target.period === period && !s.target.explicit,
  );

  return (
    <PageSubbar className="pw-subbar">
      <Segmented<RankingPeriod>
        label="榜单"
        value={period}
        onChange={onPeriod}
        options={[
          { value: "day", label: "日榜" },
          { value: "week", label: "周榜" },
          { value: "month", label: "月榜" },
        ]}
      />
      <div className="pw-subbar-switch">
        <Switch
          id="p737-ranking-auto"
          size="sm"
          checked={!!sub}
          onCheckedChange={(on) => protoStore.toggleRankingSubscription(period, on)}
        />
        <label htmlFor="p737-ranking-auto" className="k-label">
          自动收图
        </label>
        {sub && (
          <ProtoLibraryChip
            libraryId={sub.libraryId}
            onPick={(libId, libName) => protoStore.setSubscriptionsLibrary([sub.id], libId, libName)}
          />
        )}
      </div>
    </PageSubbar>
  );
}

export function BookmarksSubbar({
  visibility,
  onVisibility,
  onlyUncollected,
  onOnlyUncollected,
}: {
  visibility: "public" | "private";
  onVisibility: (next: "public" | "private") => void;
  onlyUncollected: boolean;
  onOnlyUncollected: (next: boolean) => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const sub = snap.subscriptions.find((s) => s.target.kind === "pixivBookmarks");

  return (
    <PageSubbar className="pw-subbar p737-bookmarks-subbar">
      <div className="p737-subbar-left">
        <button
          type="button"
          className={`k-btn is-sm p737-filter-toggle${onlyUncollected ? " is-active" : ""}`}
          aria-pressed={onlyUncollected}
          onClick={() => onOnlyUncollected(!onlyUncollected)}
        >
          仅看未收
        </button>
      </div>
      <Segmented<"public" | "private">
        label="收藏公开范围"
        value={visibility}
        onChange={onVisibility}
        options={[
          { value: "public", label: "公开" },
          { value: "private", label: "非公开" },
        ]}
      />
      <div className="pw-subbar-switch">
        <Switch
          id="p737-bookmarks-auto"
          size="sm"
          checked={!!sub}
          onCheckedChange={(on) => protoStore.toggleBookmarksSubscription(on)}
        />
        <label htmlFor="p737-bookmarks-auto" className="k-label">
          自动同步
        </label>
        {sub && (
          <ProtoLibraryChip
            libraryId={sub.libraryId}
            onPick={(libId, libName) => protoStore.setSubscriptionsLibrary([sub.id], libId, libName)}
          />
        )}
      </div>
    </PageSubbar>
  );
}

export function ArtistWorksBar({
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
  const subscription = snap.subscriptions.find(
    (s) => s.target.kind === "pixivArtist" && s.target.userId === artist.userId,
  );

  return (
    <PageSubbar className="pw-subbar p737-artist-bar">
      <button type="button" className="k-btn is-sm" onClick={onBack}>
        <ArrowLeft size={14} aria-hidden="true" />
        <span>画师列表</span>
      </button>
      <h2 className="k-title pw-subbar-title">{artist.name}</h2>
      <button
        type="button"
        className={`k-btn is-sm${followed ? "" : " is-primary"}`}
        onClick={() => void protoStore.toggleFollowArtist(artist.userId, !followed)}
      >
        {followed ? "已关注" : "关注"}
      </button>
      {subscription && (
        <ProtoLibraryChip
          libraryId={subscription.libraryId}
          onPick={(libId, libName) => protoStore.setSubscriptionsLibrary([subscription.id], libId, libName)}
        />
      )}
      <span className="pw-subbar-gap" />
      <Segmented<"illust" | "manga">
        label="作品类型"
        value={kind}
        onChange={onKind}
        options={[
          { value: "illust", label: "插画" },
          { value: "manga", label: "漫画" },
        ]}
      />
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
    </PageSubbar>
  );
}
