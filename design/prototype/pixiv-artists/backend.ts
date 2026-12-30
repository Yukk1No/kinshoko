// 订阅画师页的样本后端：借主界面样本（main-window-material/backend.ts）的回答，换成已登录的订阅与画师目录。不保存任何东西。
import { emit } from "@tauri-apps/api/event";
import type { ArtistDirectorySnapshot } from "../../../src/bindings/ArtistDirectorySnapshot";
import type { ArtistSubscriptionWrite } from "../../../src/bindings/ArtistSubscriptionWrite";
import type { NewSubscription } from "../../../src/bindings/NewSubscription";
import type { PixivArtist } from "../../../src/bindings/PixivArtist";
import type { PixivWork } from "../../../src/bindings/PixivWork";
import type { Subscription } from "../../../src/bindings/Subscription";
import { installBackend as installBase, replies } from "../main-window-material/backend";
import { ARTISTS, LIBRARIES } from "./artists";

const params = new URLSearchParams(location.search);
const density = Number(params.get("density")) || 240;
/** `slow`：订阅一直停在“正在写”，用来看不可用的样子。 */
const slow = params.has("slow");

let rows = params.has("many")
  ? Array.from({ length: 40 }, (_, round) => ARTISTS.map((a) => ({ ...a, userId: `${round + 1}${a.userId}` }))).flat()
  : ARTISTS;
let revision = 1;
const registrations = LIBRARIES.map((library) => ({ library, unavailable: null }));
const status = { revision: "artists", libraries: registrations };
const sidebar = { all: 120, trash: 0, folders: [] };
const subscriptions = () => rows.flatMap((row) => (row.subscription ? [row.subscription] : []));

const snapshot = (): ArtistDirectorySnapshot => ({
  context: { ownerUserId: "1", safeMode: true },
  revision,
  rows,
  sync: { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: Date.now(), running: null, error: null },
});

const changed = () => {
  revision += 1;
  void emit("state-changed", { topics: ["artist-directory", "subscription"] });
  void emit("artist-directory", { ownerUserId: "1", revision });
};

const setLibrary = (ids: string[], libraryId: string) => {
  rows = rows.map((row) =>
    row.subscription && ids.includes(row.subscription.id)
      ? { ...row, subscription: { ...row.subscription, libraryId } }
      : row,
  );
  changed();
  return subscriptions().filter((s) => ids.includes(s.id));
};

const workOf = (artist: { userId: string; name: string }, url: string): PixivWork => ({
  id: `${artist.userId}-${url}`,
  kind: "illustration",
  title: "作品",
  artist,
  tags: [],
  explicit: false,
  width: 900,
  height: 1200,
  pageCount: 1,
  pagesComplete: true,
  pages: [{ preview: url, large: url, sourcePage: 0, original: null }],
  postedAt: 0,
  bookmarked: false,
  followed: false,
  pageUrl: "https://www.pixiv.net/",
});

Object.assign(replies, {
  workspace_status: () => status,
  workspace_directories: () => ({
    status,
    registrationOrder: LIBRARIES.map((l) => l.id),
    providers: registrations.map((registration) => ({ registration, unassigned: 0, descendants: {}, sidebar })),
  }),
  shell_settings: ((base) => () => ({ ...(base({}) as object), wallDensity: density }))(replies.shell_settings),
  save_memory: () => ({
    importDestination: null,
    newLibraryParent: null,
    pixivDestination: { libraryId: "L1", folderId: null },
    subscriptionDestination: { libraryId: "L1", folderId: null },
    captureDestination: null,
  }),
  subscription_status: () => ({
    enabled: true,
    login: { state: "loggedIn", account: { userId: "1", name: "me", explicitAllowed: true, avatar: "" } },
    signingIn: false,
    checking: false,
    newCount: 0,
    backoffUntil: null,
  }),
  subscriptions,
  subscription_mark_seen: () => null,
  subscription_collected: () => [],
  subscription_previews: () => [],
  subscription_old_images: () => [],
  subscription_set_follow: () => null,
  subscription_browse: (args) => {
    const feed = args.feed as { kind: string; userId?: string };
    const from = feed.userId ? rows.filter((row) => row.userId === feed.userId) : rows.slice(0, 22);
    return { works: from.flatMap((row) => row.previewWorks.map((work) => workOf(row, work.url))), next: null };
  },
  subscription_artist_profile: (args) => {
    const row = rows.find((r) => r.userId === args.userId);
    return { kind: "fresh", artist: { userId: args.userId, name: row?.name ?? null, avatar: row?.avatar ?? null }, bio: null };
  },
  subscription_search_artists: () => ({
    artists: rows.slice(0, 22).map(
      (row): PixivArtist => ({
        userId: row.userId,
        name: row.name,
        avatar: row.avatar,
        followed: row.follow !== "none",
        works: row.previewWorks.map((work) => workOf(row, work.url)),
      }),
    ),
    next: null,
  }),
  artist_directory_read: snapshot,
  artist_directory_sync: () => snapshot().sync,
  artist_subscriptions_set: async (args) => {
    if (slow) await new Promise(() => {});
    await new Promise((done) => setTimeout(done, 250));
    const desired = args.desired as { userId: string; subscription: NewSubscription | null }[];
    const writes: ArtistSubscriptionWrite[] = [];
    for (const { userId, subscription } of desired) {
      rows = rows.map((row) => {
        if (row.userId !== userId) return row;
        const outcome = subscription ? (row.subscription ? "changed" : "inserted") : "removed";
        writes.push({ userId, outcome });
        const next = subscription && {
          id: `s-${userId}`, target: { kind: "pixivArtist", userId }, since: null, skipped: 0, createdAt: Date.now(),
          lastCheckedAt: null, lastError: null, lastFailedAt: null, ...row.subscription, ...subscription,
        };
        return { ...row, subscription: next as Subscription | null };
      });
    }
    changed();
    return { snapshot: snapshot(), subscriptions: subscriptions(), writes };
  },
  subscription_set_library: (args) => setLibrary(args.ids as string[], args.libraryId as string),
  subscription_set_libraries: (args) => {
    const changes = args.changes as { id: string; toLibraryId: string }[];
    return setLibrary(changes.map((c) => c.id), changes[0].toLibraryId);
  },
} satisfies typeof replies);

export function installBackend() {
  installBase();
  const internals = (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (path: string, protocol?: string) => string } }).__TAURI_INTERNALS__;
  internals.convertFileSrc = (_path, protocol) => (protocol === "pximg" ? "/__pximg/" : "/__thumb/");
}
