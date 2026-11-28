import { emit } from "@tauri-apps/api/event";
import type { RankingPeriod } from "../../../src/bindings/RankingPeriod";
import type { Subscription } from "../../../src/bindings/Subscription";
import type { SubscriptionStatus } from "../../../src/bindings/SubscriptionStatus";
import type { ToastApi } from "../../../src/ui/Toast";
import { workPageId } from "./artwork";
import type { ProtoPlace, ProtoState, ProtoSubscription, ProtoWork } from "./types";
import { deriveWorkModel } from "./workState";

export type SubscriptionHost = {
  getState: () => ProtoState;
  update: (patch: Partial<ProtoState> | ((prev: ProtoState) => ProtoState)) => void;
  toast: () => ToastApi | null;
  showExpiredError: (prefix: string) => void;
};

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export function buildWorkspaceStatusFromState(state: ProtoState) {
  return {
    revision: `proto-${state.wallRevision}`,
    libraries: state.libraries.map((lib) => ({
      library: { id: lib.id, name: lib.name, root: lib.root },
      unavailable: lib.unavailable ? { code: "notFound" } : null,
    })),
  };
}

export function buildSubscriptionStatusFromState(state: ProtoState): SubscriptionStatus {
  return {
    enabled: true,
    login:
      state.loginState === "loggedIn"
        ? {
            state: "loggedIn",
            account: {
              userId: "990012",
              name: "KuroSketch",
              avatar: "https://i.pximg.net/proto/avatar/self",
              explicitAllowed: true,
            },
          }
        : {
            state: "expired",
            account: {
              userId: "990012",
              name: "KuroSketch",
              avatar: "https://i.pximg.net/proto/avatar/self",
              explicitAllowed: true,
            },
          },
    signingIn: false,
    checking: state.checking,
    newCount: 0,
    backoffUntil: null,
  };
}

export async function toggleFollowArtistOp(
  host: SubscriptionHost,
  artistId: string,
  on: boolean,
  undoSubSnapshot?: ProtoSubscription,
): Promise<void> {
  const artist = host.getState().artists.get(artistId);
  if (!artist) return;

  const prevFollowed = artist.followed;
  host.update((prev) => {
    const nextArtists = new Map(prev.artists);
    nextArtists.set(artistId, { ...artist, followed: on });
    return { ...prev, artists: nextArtists };
  });

  await sleep(140);

  const state = host.getState();
  if (state.loginState === "expired") {
    host.update((prev) => {
      const nextArtists = new Map(prev.artists);
      nextArtists.set(artistId, { ...artist, followed: prevFollowed });
      return { ...prev, artists: nextArtists };
    });
    host.showExpiredError(on ? "无法关注" : "无法取消关注");
    return;
  }

  if (on) {
    const existing = state.subscriptions.find(
      (s) => s.target.kind === "pixivArtist" && s.target.userId === artistId,
    );
    if (!existing) {
      const targetLib =
        undoSubSnapshot?.libraryId ??
        state.subscriptionDestination?.libraryId ??
        state.libraries.find((l) => !l.unavailable)?.id ??
        "L1";
      const newSub: ProtoSubscription = undoSubSnapshot ?? {
        id: `sub-artist-${artistId}`,
        target: { kind: "pixivArtist", userId: artistId },
        name: artist.name,
        libraryId: targetLib,
        includeExplicit: true,
        includeManga: false,
        backlog: { kind: "newOnly" },
        since: Date.now(),
        skipped: 0,
        createdAt: Date.now(),
        lastCheckedAt: Date.now(),
        lastError: null,
        lastFailedAt: null,
      };
      host.update((prev) => ({
        ...prev,
        subscriptions: [...prev.subscriptions, newSub],
        goneSubscriptions: prev.goneSubscriptions.filter((g) => g.id !== newSub.id),
      }));
    }
    return;
  }

  const removed = state.subscriptions.find(
    (s) => s.target.kind === "pixivArtist" && s.target.userId === artistId,
  );
  if (removed) {
    host.update((prev) => ({
      ...prev,
      subscriptions: prev.subscriptions.filter((s) => s.id !== removed.id),
      goneSubscriptions: [removed, ...prev.goneSubscriptions.filter((g) => g.id !== removed.id)],
    }));
  }
  host.toast()?.show({
    title: `已取消关注 ${artist.name}`,
    tone: "success",
    action: {
      label: "撤销",
      onClick: () => void toggleFollowArtistOp(host, artistId, true, removed),
    },
  });
}

export function unsubscribeKeepFollowOp(host: SubscriptionHost, subscriptionId: string): void {
  const removed = host.getState().subscriptions.find((s) => s.id === subscriptionId);
  if (!removed) return;
  host.update((prev) => ({
    ...prev,
    subscriptions: prev.subscriptions.filter((s) => s.id !== subscriptionId),
    goneSubscriptions: [removed, ...prev.goneSubscriptions.filter((g) => g.id !== removed.id)],
  }));
  const label =
    removed.target.kind === "pixivArtist"
      ? `不再自动收 ${removed.name}，pixiv 上仍关注`
      : `已取消订阅 ${removed.name}`;
  host.toast()?.show({
    title: label,
    tone: "success",
    action: {
      label: "撤销",
      onClick: () => restoreSubscriptionsOp(host, [removed]),
    },
  });
}

export function restoreSubscriptionsOp(host: SubscriptionHost, subs: readonly ProtoSubscription[]): void {
  host.update((prev) => {
    const existingIds = new Set(prev.subscriptions.map((s) => s.id));
    const toAdd = subs.filter((s) => !existingIds.has(s.id));
    const restoreIds = new Set(toAdd.map((s) => s.id));
    return {
      ...prev,
      subscriptions: [...prev.subscriptions, ...toAdd],
      goneSubscriptions: prev.goneSubscriptions.filter((g) => !restoreIds.has(g.id)),
    };
  });
}

export function setSubscriptionsLibraryOp(
  host: SubscriptionHost,
  subscriptionIds: readonly string[],
  libraryId: string,
  newLibName?: string,
): void {
  const state = host.getState();
  const targets = state.subscriptions.filter(
    (s) => subscriptionIds.includes(s.id) && s.libraryId !== libraryId,
  );
  if (targets.length === 0) return;

  const prevMap = new Map(targets.map((s) => [s.id, s.libraryId]));
  const targetLibName = newLibName ?? state.libraries.find((l) => l.id === libraryId)?.name ?? libraryId;

  host.update((prev) => ({
    ...prev,
    subscriptions: prev.subscriptions.map((s) => (prevMap.has(s.id) ? { ...s, libraryId } : s)),
  }));

  const title =
    targets.length === 1
      ? `${targets[0]!.name} 以后收进「${targetLibName}」，已收的图留在原来的库`
      : `${targets.length} 项订阅以后收进「${targetLibName}」`;

  host.toast()?.show({
    title,
    tone: "success",
    action: {
      label: "撤销",
      onClick: () => {
        host.update((prev) => ({
          ...prev,
          subscriptions: prev.subscriptions.map((s) => {
            const oldId = prevMap.get(s.id);
            return oldId ? { ...s, libraryId: oldId } : s;
          }),
        }));
      },
    },
  });
}

export function toggleRankingSubscriptionOp(host: SubscriptionHost, period: RankingPeriod, on: boolean): void {
  const state = host.getState();
  const existing = state.subscriptions.find(
    (s) => s.target.kind === "pixivRanking" && s.target.period === period && !s.target.explicit,
  );
  if (!on) {
    if (existing) unsubscribeKeepFollowOp(host, existing.id);
    return;
  }
  if (existing) return;
  const libraryId =
    state.subscriptionDestination?.libraryId ??
    state.libraries.find((l) => !l.unavailable)?.id ??
    "L1";
  const names: Record<RankingPeriod, string> = { day: "日榜前 50", week: "周榜前 50", month: "月榜前 50" };
  const sub: ProtoSubscription = {
    id: `sub-ranking-${period}`,
    target: { kind: "pixivRanking", period, top: 50, explicit: false },
    name: names[period],
    libraryId,
    includeExplicit: false,
    includeManga: false,
    backlog: { kind: "all" },
    since: Date.now(),
    skipped: 0,
    createdAt: Date.now(),
    lastCheckedAt: Date.now(),
    lastError: null,
    lastFailedAt: null,
  };
  host.update((prev) => ({ ...prev, subscriptions: [...prev.subscriptions, sub] }));
}

export function toggleBookmarksSubscriptionOp(host: SubscriptionHost, on: boolean): void {
  const state = host.getState();
  const existing = state.subscriptions.find((s) => s.target.kind === "pixivBookmarks");
  if (!on) {
    if (existing) unsubscribeKeepFollowOp(host, existing.id);
    return;
  }
  if (existing) return;
  const libraryId =
    state.subscriptionDestination?.libraryId ??
    state.libraries.find((l) => !l.unavailable)?.id ??
    "L1";
  const sub: ProtoSubscription = {
    id: "sub-bookmarks",
    target: { kind: "pixivBookmarks" },
    name: "我的收藏夹",
    libraryId,
    includeExplicit: true,
    includeManga: false,
    backlog: { kind: "newOnly" },
    privateBacklog: { kind: "newOnly" },
    since: Date.now(),
    skipped: 0,
    createdAt: Date.now(),
    lastCheckedAt: Date.now(),
    lastError: null,
    lastFailedAt: null,
  };
  host.update((prev) => ({ ...prev, subscriptions: [...prev.subscriptions, sub] }));
}

export function updateSubscriptionOptionsOp(
  host: SubscriptionHost,
  id: string,
  includeExplicit: boolean,
  includeManga: boolean,
  top: number | null,
): Subscription | null {
  let updated: Subscription | null = null;
  host.update((prev) => ({
    ...prev,
    subscriptions: prev.subscriptions.map((s) => {
      if (s.id !== id) return s;
      const target = top !== null && s.target.kind === "pixivRanking" ? { ...s.target, top } : s.target;
      updated = { ...s, includeExplicit, includeManga, target };
      return updated;
    }),
  }));
  return updated;
}

export function toggleLibraryUnavailableOp(host: SubscriptionHost, libraryId: string, unavailable: boolean): void {
  host.update((prev) => ({
    ...prev,
    libraries: prev.libraries.map((lib) => (lib.id === libraryId ? { ...lib, unavailable } : lib)),
  }));
  void emit("workspace-changed", buildWorkspaceStatusFromState(host.getState()));
}

/** 为工作区「图片与文件夹」生成当前所有已收图库的本地卡片，支持“在图库里查看”真切跳到真实参考图。 */
export function listCollectedLibraryCardsFromState(state: ProtoState, libraryFilter: string | null, safeMode: boolean) {
  const cards: Array<{
    id: string;
    width: number;
    height: number;
    adult: boolean;
    libraryId: string;
    imageId: string;
    title: string;
    sources: Array<{
      libraryId: string;
      libraryName: string;
      imageId: string;
      unavailable: null;
      matches: boolean;
      deleted: boolean;
    }>;
  }> = [];
  for (const workId of state.workOrder) {
    const w = state.works.get(workId);
    if (!w || w.kind === "animation" || (safeMode && w.explicit)) continue;
    for (const page of w.pages) {
      const libs = Object.entries(w.collectedByLibrary)
        .filter(([, pages]) => pages.includes(page.index))
        .map(([id]) => id);
      if (libs.length === 0) continue;
      if (libraryFilter && !libs.includes(libraryFilter)) continue;
      const primaryLib = libraryFilter ?? libs[0]!;
      const imageId = workPageId(w.id, page.index);
      cards.push({
        id: imageId,
        width: page.width,
        height: page.height,
        adult: w.explicit,
        libraryId: primaryLib,
        imageId,
        title: w.title,
        sources: libs.map((id) => ({
          libraryId: id,
          libraryName: state.libraries.find((l) => l.id === id)?.name ?? id,
          imageId,
          unavailable: null,
          matches: true,
          deleted: false,
        })),
      });
    }
  }
  return cards;
}

export function filterWorksForPlaceFromState(
  state: ProtoState,
  place: ProtoPlace,
  options: {
    rankingPeriod?: RankingPeriod;
    bookmarkVisibility?: "public" | "private";
    onlyUncollected?: boolean;
    artistId?: string;
    artistKind?: "illust" | "manga";
    searchText?: string;
    section?: "following" | "recommended";
  },
): ProtoWork[] {
  const results: ProtoWork[] = [];
  for (const id of state.workOrder) {
    const w = state.works.get(id);
    if (!w) continue;
    if (state.safeMode && w.explicit) continue;

    if (options.searchText !== undefined) {
      const q = options.searchText.trim().toLowerCase();
      const artistName = state.artists.get(w.artistId)?.name.toLowerCase() ?? "";
      const hit =
        !q ||
        w.title.toLowerCase().includes(q) ||
        artistName.includes(q) ||
        w.tags.some((tag) => tag.toLowerCase().includes(q));
      if (!hit) continue;
      results.push(w);
      continue;
    }

    if (place === "following") {
      if (options.section === "recommended") {
        if (!w.places.recommended || w.places.following) continue;
      } else if (!w.places.following) continue;
    } else if (place === "recommended") {
      if (!w.places.recommended) continue;
    } else if (place === "ranking") {
      const period = options.rankingPeriod ?? "day";
      if (!w.places.ranking?.includes(period)) continue;
    } else if (place === "bookmarks") {
      if (!w.bookmarked) continue;
      const vis = options.bookmarkVisibility ?? "public";
      const isPriv = w.bookmarkPrivate;
      if ((vis === "private") !== isPriv) continue;
      if (options.onlyUncollected) {
        const m = deriveWorkModel(w, undefined, state.libraries);
        if (m.coverage === "full" || m.coverage === "unsupported") continue;
      }
    } else if (place === "artists" && options.artistId) {
      if (w.artistId !== options.artistId) continue;
      const kindWanted = options.artistKind ?? "illust";
      if (kindWanted === "manga" && w.kind !== "manga") continue;
      if (kindWanted === "illust" && w.kind === "manga") continue;
    }

    results.push(w);
  }
  return results;
}
