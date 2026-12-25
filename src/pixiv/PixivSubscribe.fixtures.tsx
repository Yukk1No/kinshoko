import { afterEach, beforeEach } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import type { ArtistSubscriptionWrite } from "../bindings/ArtistSubscriptionWrite";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { FollowState } from "../bindings/FollowState";
import type { NewSubscription } from "../bindings/NewSubscription";
import type { PixivWork } from "../bindings/PixivWork";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { ToastProvider } from "../ui/Toast";
import { fakeBackend } from "../test/backend";
import { pushStateChanged } from "../test/stateChanged";
import { PixivHome } from "./PixivHome";

// 订阅管理（#461 第 6、7 步）：关注与订阅分开（D3），榜单与收藏夹的就地开关和收进的库，画师页的卡片、批量改库与退订。几处改的是同一份名单。

function work(id: string, artist = { userId: "77", name: "小林" }): PixivWork {
  const page = {
    preview: `https://i.pximg.net/c/540x540_70/img-master/${id}_p0.jpg`,
    large: `https://i.pximg.net/c/600x1200_90/img-master/${id}_p0.jpg`,
    sourcePage: 0,
    original: `https://i.pximg.net/img-original/${id}_p0.png`,
  };
  return {
    id,
    kind: "illustration",
    title: `作品${id}`,
    artist,
    tags: [],
    explicit: false,
    width: 1000,
    height: 1400,
    pageCount: 1,
    pagesComplete: true,
    pages: [page],
    postedAt: 0,
    bookmarked: false,
    followed: false,
    pageUrl: `https://www.pixiv.net/artworks/${id}`,
  };
}

const libraries = [
  { library: { id: "L", name: "参考库", root: "C:/l" }, unavailable: null },
  { library: { id: "P", name: "pixiv", root: "C:/p" }, unavailable: null },
];

export function stored(s: NewSubscription, id: string): Subscription {
  return {
    id,
    target: s.target,
    name: s.name,
    libraryId: s.libraryId,
    includeExplicit: s.includeExplicit,
    includeManga: s.includeManga,
    backlog: s.backlog,
    since: null,
    skipped: 0,
    createdAt: 0,
    lastCheckedAt: null,
    lastError: null,
    lastFailedAt: null,
  } as Subscription;
}

let extraDirectoryArtists: DirectoryArtist[] = [];
let directoryFollow = new Map<string, FollowState>();

export function setExtraDirectoryArtists(rows: DirectoryArtist[]) {
  extraDirectoryArtists = rows;
}

export function setDirectoryFollow(userId: string, follow: FollowState) {
  directoryFollow.set(userId, follow);
}
let directoryRevision = 1;

function directorySnapshot(safeMode = false): ArtistDirectorySnapshot {
  const rows = list.flatMap((subscription) => {
    if (subscription.target.kind !== "pixivArtist") return [];
    return [
      {
        userId: subscription.target.userId,
        name: subscription.name,
        avatar: null,
        follow: directoryFollow.get(subscription.target.userId) ?? "none",
        followSeenAt: directoryFollow.has(subscription.target.userId) ? Date.now() : null,
        subscription,
        received: 0,
        lastReceivedAt: subscription.lastCheckedAt,
        previewWorks: [],
      },
    ];
  });
  const subscribedIds = new Set(rows.map((row) => row.userId));
  return {
    context: { ownerUserId: "1", safeMode },
    revision: directoryRevision,
    rows: [
      ...rows,
      ...extraDirectoryArtists.filter((row) => !subscribedIds.has((row as { userId?: string }).userId ?? "")),
    ],
    sync: { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null },
  };
}

export let fake: ReturnType<typeof fakeBackend.typed>;
export let list: Subscription[];

export function setList(next: Subscription[]) {
  list = next;
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  HTMLElement.prototype.scrollTo = () => {};
  mockConvertFileSrc("windows");
  directoryRevision = 1;
  extraDirectoryArtists = [];
  directoryFollow = new Map();
  list = [
    stored(
      {
        target: { kind: "pixivArtist", userId: "2" },
        name: "山田",
        libraryId: "L",
        includeExplicit: true,
        includeManga: false,
        backlog: { kind: "newOnly" },
      },
      "s-2",
    ),
  ];
  let next = 0;
  fake = fakeBackend.typed({
    workspace_directories: {
      status: { revision: "test", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: { all: 0, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    },
    // 这个入口上次亲手选的收图目标是 pixiv 库。
    save_memory: {
      importDestination: null,
      newLibraryParent: null,
      pixivDestination: { libraryId: "P", folderId: null },
      subscriptionDestination: null,
      captureDestination: null,
    },
    subscriptions: () => list,
    subscription_status: {
      enabled: true,
      login: { state: "loggedIn", account: { userId: "1", name: "me", explicitAllowed: true, avatar: "" } },
      signingIn: false,
      checking: false,
      newCount: 0,
      backoffUntil: null,
    },
    subscription_artist_profile: (args) => ({
      kind: "fresh",
      artist: { userId: args.userId, name: null, avatar: null },
      bio: null,
    }),
    subscription_browse: (args) => {
      const feed = args.feed as { kind: string };
      if (feed.kind === "following") return { works: [work("1")], next: null };
      return { works: [], next: null };
    },
    subscription_collected: [],
    subscription_set_follow: null,
    subscription_add: (args) => {
      const added = (args.subscriptions as NewSubscription[]).map((s) => stored(s, `new-${++next}`));
      list = [...list, ...added];
      return added;
    },
    subscription_remove: (args) => {
      list = list.filter((s) => s.id !== args.id);
      return null;
    },
    artist_directory_read: (args) => directorySnapshot(!!args.safeMode),
    artist_directory_sync: () => directorySnapshot().sync,
    artist_subscriptions_set: (args) => {
      const desired = args.desired as {
        userId: string;
        subscription: {
          name: string;
          libraryId: string;
          includeExplicit: boolean;
          includeManga: boolean;
          backlog: never;
        } | null;
      }[];
      const normalized = (userId: string) => userId.replace(/^0+/, "") || "0";
      const isArtist = (subscription: Subscription, userId: string) =>
        subscription.target.kind === "pixivArtist" && normalized(subscription.target.userId) === normalized(userId);
      const writes: ArtistSubscriptionWrite[] = desired.map((row) => {
        const existing = list.find((subscription) => isArtist(subscription, row.userId));
        const same =
          existing &&
          row.subscription &&
          existing.libraryId === row.subscription.libraryId &&
          existing.includeExplicit === row.subscription.includeExplicit &&
          existing.includeManga === row.subscription.includeManga;
        return {
          userId: normalized(row.userId),
          outcome: existing
            ? row.subscription
              ? same
                ? "unchanged"
                : "changed"
              : "removed"
            : row.subscription
              ? "inserted"
              : "unchanged",
        };
      });
      for (const row of desired) {
        const existing = list.find((subscription) => isArtist(subscription, row.userId));
        list = list.filter((subscription) => !isArtist(subscription, row.userId));
        if (row.subscription) {
          list = [
            ...list,
            existing
              ? {
                  ...existing,
                  name: row.subscription.name,
                  libraryId: row.subscription.libraryId,
                  includeExplicit: row.subscription.includeExplicit,
                  includeManga: row.subscription.includeManga,
                  backlog: row.subscription.backlog,
                }
              : stored(
                  {
                    target: { kind: "pixivArtist", userId: row.userId },
                    name: row.subscription.name,
                    libraryId: row.subscription.libraryId,
                    includeExplicit: row.subscription.includeExplicit,
                    includeManga: row.subscription.includeManga,
                    backlog: row.subscription.backlog,
                  },
                  `new-${row.userId}`,
                ),
          ];
        }
      }
      directoryRevision += 1;
      void pushStateChanged(["artist-directory"]);
      void emit("artist-directory", { ownerUserId: "1", revision: directoryRevision });
      void pushStateChanged(["subscription"]);
      void emit("subscription-status", {
        enabled: true,
        login: { state: "loggedIn", account: { userId: "1", name: "me", explicitAllowed: true, avatar: "" } },
        signingIn: false,
        checking: false,
        newCount: 0,
      });
      return { snapshot: directorySnapshot(!!args.safeMode), subscriptions: list, writes };
    },
    subscription_previews: [],
    subscription_old_images: [],
    subscription_move_old: { moved: 0, kept: 0, works: [] },
    subscription_undo_move: null,
    subscription_set_libraries: (args) => {
      const changes = args.changes as { id: string; libraryId: string; toLibraryId: string }[];
      const ids = changes.map((change) => change.id);
      const conflict = changes.some((change) => list.find((s) => s.id === change.id)?.libraryId !== change.libraryId);
      if (conflict) throw { code: "subscriptionUnknown" };
      const byId = new Map(changes.map((change) => [change.id, change.toLibraryId]));
      list = list.map((s) => (byId.has(s.id) ? { ...s, libraryId: byId.get(s.id)! } : s));
      return list.filter((s) => ids.includes(s.id));
    },
    subscription_set_library: (args) => {
      const ids = args.ids as string[];
      list = list.map((s) => (ids.includes(s.id) ? { ...s, libraryId: args.libraryId as string } : s));
      return list.filter((s) => ids.includes(s.id));
    },
  });
});
afterEach(cleanup);

export function homeElement(safe = false) {
  return (
    <ToastProvider>
      <SaveDestinationProvider safe={safe}>
        <PixivHome safe={safe} />
      </SaveDestinationProvider>
    </ToastProvider>
  );
}

export function renderHome(safe = false) {
  return render(homeElement(safe));
}

export const place = (name: string) =>
  within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: new RegExp(`^${name}$`) });

/** 推送一次订阅状态：后台在不在检查、累计收了几张新图。 */
export async function pushStatus(checking: boolean, newCount: number) {
  const status: SubscriptionStatus = {
    enabled: true,
    login: { state: "loggedIn", account: { userId: "1", name: "me", explicitAllowed: true, avatar: "" } },
    signingIn: false,
    checking,
    newCount,
    backoffUntil: null,
  };
  fake.on("subscription_status", status);
  await act(async () => {
    await pushStateChanged(["subscription"]);
    await emit("subscription-status", status);
  });
}
