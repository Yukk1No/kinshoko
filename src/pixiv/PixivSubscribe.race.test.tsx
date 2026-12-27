import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import type { ArtistSubscriptionWrite } from "../bindings/ArtistSubscriptionWrite";
import type { NewSubscription } from "../bindings/NewSubscription";
import type { PixivWork } from "../bindings/PixivWork";
import type { Subscription } from "../bindings/Subscription";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { ToastProvider } from "../ui/Toast";
import { fakeBackend } from "../test/backend";
import { pushStateChanged } from "../test/stateChanged";
import { PixivHome } from "./PixivHome";

// 订阅名单共享镜像（#741）在订阅页的交错竞态：检查引发的旧读取不能盖掉先完成的退订。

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

function stored(s: NewSubscription, id: string): Subscription {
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

let fake: ReturnType<typeof fakeBackend.typed>;
let list: Subscription[];

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  HTMLElement.prototype.scrollTo = () => {};
  mockConvertFileSrc("windows");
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
  directoryRevisionForTest = 1;
  directorySnapshotForTest = (args: { safeMode?: boolean }) => ({
    context: { ownerUserId: "1", safeMode: !!args.safeMode },
    revision: directoryRevisionForTest,
    rows: list.flatMap((subscription) => {
      if (subscription.target.kind !== "pixivArtist") return [];
      return [
        {
          userId: subscription.target.userId,
          name: subscription.name,
          avatar: null,
          follow: "none" as const,
          followSeenAt: null,
          subscription,
          received: 0,
          lastReceivedAt: subscription.lastCheckedAt,
          previewWorks: args.safeMode
            ? []
            : [
                {
                  workId: "adult",
                  page: 0,
                  url: "https://i.pximg.net/c/540x540_70/img-master/adult_p0.jpg",
                  rating: "explicit" as const,
                },
              ],
        },
      ];
    }),
    sync: { complete: true, lastFullSyncAt: 1, lastHeadCheckAt: null, running: null, error: null },
  });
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
      const current = list.find((s) => s.id === args.id);
      const { expected } = args;
      if (
        !current ||
        expected?.id !== current.id ||
        expected.libraryId !== current.libraryId ||
        expected.includeExplicit !== current.includeExplicit ||
        expected.includeManga !== current.includeManga
      )
        throw { code: "subscriptionUnknown" };
      list = list.filter((s) => s.id !== args.id);
      return null;
    },
    artist_directory_read: (args) => directorySnapshotForTest(args),
    artist_directory_sync: () => ({
      complete: true,
      lastFullSyncAt: 1,
      lastHeadCheckAt: null,
      running: null,
      error: null,
    }),
    artist_subscriptions_set: (args) => {
      const desiredRows = args.desired;
      const writes: ArtistSubscriptionWrite[] = desiredRows.map((desired) => {
        const existed = list.some(
          (subscription) => subscription.target.kind === "pixivArtist" && subscription.target.userId === desired.userId,
        );
        return {
          userId: desired.userId,
          outcome: existed
            ? desired.subscription
              ? "changed"
              : "removed"
            : desired.subscription
              ? "inserted"
              : "unchanged",
        };
      });
      for (const desired of desiredRows) {
        const isArtist = (subscription: Subscription) =>
          subscription.target.kind === "pixivArtist" && subscription.target.userId === desired.userId;
        const existing = list.find(isArtist);
        list = list.filter((subscription) => !isArtist(subscription));
        if (!desired.subscription) continue;
        list = [
          ...list,
          {
            ...existing,
            ...desired.subscription,
            id: existing?.id ?? `directory-${desired.userId}`,
            target: { kind: "pixivArtist", userId: desired.userId },
          } as Subscription,
        ];
      }
      directoryRevisionForTest += 1;
      return { snapshot: directorySnapshotForTest(args), subscriptions: list, writes };
    },
    subscription_previews: [],
    subscription_old_images: [],
    subscription_move_old: { moved: 0, kept: 0, works: [] },
    subscription_undo_move: null,
    subscription_set_libraries: (args) => {
      const changes = args.changes as { id: string; toLibraryId: string }[];
      const byId = new Map(changes.map((change) => [change.id, change.toLibraryId]));
      list = list.map((s) => (byId.has(s.id) ? { ...s, libraryId: byId.get(s.id)! } : s));
      return list.filter((s) => byId.has(s.id));
    },
    subscription_set_library: (args) => {
      const ids = args.ids as string[];
      list = list.map((s) => (ids.includes(s.id) ? { ...s, libraryId: args.libraryId as string } : s));
      return list.filter((s) => ids.includes(s.id));
    },
  });
});
afterEach(cleanup);

function homeElement(safe: boolean) {
  return (
    <ToastProvider>
      <SaveDestinationProvider safe={safe}>
        <PixivHome safe={safe} />
      </SaveDestinationProvider>
    </ToastProvider>
  );
}

function renderHome() {
  return render(homeElement(false));
}

const place = (name: string) =>
  within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: new RegExp(`^${name}$`) });

async function artistCards() {
  fireEvent.click(place("画师"));
  return screen.findByRole("listbox", { name: "画师" });
}

async function openMore(name: string) {
  fireEvent.click(
    within(await screen.findByRole("listbox", { name: "画师" })).getByRole("button", { name: `更多操作：${name}` }),
  );
  return screen.findByRole("menu", { name: `更多操作：${name}` });
}

let directoryRevisionForTest = 1;
let directorySnapshotForTest: (args: { safeMode?: boolean }) => ArtistDirectorySnapshot = () => {
  throw new Error("directory fixture not ready");
};

describe("订阅页共享镜像的交错竞态", () => {
  it.each([
    { change: "退订后重订", patch: { id: "replacement" } },
    { change: "改库", patch: { libraryId: "P" } },
    { change: "收漫画", patch: { includeManga: true } },
    { change: "不收 R-18", patch: { includeExplicit: false } },
  ])("同画师$change 后点旧撤销，只尝试删除原记录，冲突后重读", async ({ patch }) => {
    renderHome();
    fireEvent.contextMenu(await screen.findByRole("option", { name: "作品1，小林" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "关注" }));
    fireEvent.click(await screen.findByRole("button", { name: "订阅" }));
    await screen.findByText("已订阅「小林」");
    const undo = screen.getByRole("button", { name: "撤销" });

    const changed = { ...list[1], ...patch };
    list = [list[0], changed];
    await act(() => pushStateChanged(["subscription"]));
    const reads = fake.calls("subscriptions").length;
    fireEvent.click(undo);
    expect(fake.calls("subscription_remove").map((call) => call.args)).toEqual([
      { id: "new-1", expected: { id: "new-1", libraryId: "L", includeExplicit: true, includeManga: false } },
    ]);
    await waitFor(() => expect(fake.calls("subscriptions").length).toBeGreaterThan(reads));
    expect(list).toContainEqual(changed);
  });

  it("重读先发出、退订先完成时，旧名单后返回也不把画师放回来", async () => {
    let reads = 0;
    let releaseOldRead: (() => void) | null = null;
    fake.on("subscriptions", () => {
      reads++;
      if (reads === 2) {
        const old = list;
        return new Promise<Subscription[]>((resolve) => {
          releaseOldRead = () => resolve(old);
        });
      }
      return list;
    });
    renderHome();
    const cards = await artistCards();
    expect(within(cards).getByRole("button", { name: "看 山田 的作品" })).toBeTruthy();

    const status = { enabled: true, login: { state: "loggedIn", account: { userId: "1", name: "me" } }, newCount: 0 };
    await act(async () => {
      await pushStateChanged(["subscription"]);
      await emit("subscription-status", { ...status, checking: true });
    });
    await waitFor(() => expect(fake.calls("subscriptions")).toHaveLength(2));
    fireEvent.click(within(await openMore("山田")).getByRole("menuitem", { name: "取消订阅" }));
    await screen.findByText("不再自动收 山田");
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "看 山田 的作品" })).toBeNull();

    await act(async () => releaseOldRead!());
    expect(screen.queryByRole("button", { name: "看 山田 的作品" })).toBeNull();
  });

  it("安全模式切换时，切换前发出的目录读取晚到也不上屏", async () => {
    let hold = false;
    let releaseUnsafe: (() => void) | null = null;
    fake.on("artist_directory_read", (args) => {
      if (args.safeMode || !hold) return directorySnapshotForTest(args);
      return new Promise<ArtistDirectorySnapshot>((resolve) => {
        releaseUnsafe = () => resolve(directorySnapshotForTest(args));
      });
    });
    const view = render(homeElement(false));
    await artistCards();
    const card = () =>
      within(screen.getByRole("listbox", { name: "画师" }))
        .getByText("山田")
        .closest("li") as HTMLElement;
    await waitFor(() => expect(card().querySelectorAll("img")).toHaveLength(1));

    hold = true;
    directoryRevisionForTest += 1;
    await act(() => emit("artist-directory", { ownerUserId: "1", revision: directoryRevisionForTest }));
    await waitFor(() =>
      expect(fake.calls("artist_directory_read").filter((call) => call.args.safeMode === false).length).toBeGreaterThan(
        1,
      ),
    );

    view.rerender(homeElement(true));
    await waitFor(() => expect(card().querySelectorAll("img")).toHaveLength(0));
    await act(async () => releaseUnsafe!());
    expect(card().querySelectorAll("img")).toHaveLength(0);
  });
});
