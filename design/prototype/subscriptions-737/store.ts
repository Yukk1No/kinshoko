import { emit } from "@tauri-apps/api/event";
import type { Artist } from "../../../src/bindings/Artist";
import type { OpenInKinshoko } from "../../../src/bindings/OpenInKinshoko";
import type { RankingPeriod } from "../../../src/bindings/RankingPeriod";
import type { SaveDestination } from "../../../src/bindings/SaveDestination";
import type { Subscription } from "../../../src/bindings/Subscription";
import type { SubscriptionStatus } from "../../../src/bindings/SubscriptionStatus";
import { flyToLibrary } from "../../../src/pixiv/flyToLibrary";
import type { ToastApi } from "../../../src/ui/Toast";
import { workPageId } from "./artwork";
import {
  dismissBatchJob,
  retryBatchJobRemaining,
  selectBatchJobFailures,
  startBatchJob,
  stopBatchJob,
  type BatchHost,
} from "./batchRunner";
import {
  createInitialArtists,
  createInitialLibraries,
  createInitialSubscriptions,
  createInitialWorks,
} from "./data";
import {
  buildSubscriptionStatusFromState,
  buildWorkspaceStatusFromState,
  filterWorksForPlaceFromState,
  listCollectedLibraryCardsFromState,
  restoreSubscriptionsOp,
  setSubscriptionsLibraryOp,
  toggleBookmarksSubscriptionOp,
  toggleFollowArtistOp,
  toggleLibraryUnavailableOp,
  toggleRankingSubscriptionOp,
  unsubscribeKeepFollowOp,
  updateSubscriptionOptionsOp,
  type SubscriptionHost,
} from "./subscriptionQueries";
import type {
  BatchMode,
  BatchTaskItem,
  DestinationPrompt,
  ProtoArtist,
  ProtoLibrary,
  ProtoPlace,
  ProtoState,
  ProtoSubscription,
  ProtoWork,
  WorkBusy,
} from "./types";
import { deriveWorkModel } from "./workState";

export type { DestinationPrompt, ProtoState };

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function folderExists(folders: readonly ProtoLibrary["folders"][number][], folderId: string): boolean {
  for (const f of folders) {
    if (f.id === folderId || folderExists(f.children, folderId)) return true;
  }
  return false;
}

export function isDestinationUsable(
  dest: SaveDestination | null,
  libraries: readonly ProtoLibrary[],
): dest is SaveDestination {
  if (!dest) return false;
  const lib = libraries.find((l) => l.id === dest.libraryId);
  if (!lib || lib.unavailable) return false;
  if (dest.folderId === null) return true;
  return folderExists(lib.folders, dest.folderId);
}

export function computePrefillDestination(
  libraries: readonly ProtoLibrary[],
  subDest: SaveDestination | null,
): SaveDestination | null {
  if (subDest) {
    const subLib = libraries.find((l) => l.id === subDest.libraryId && !l.unavailable);
    if (subLib) return { libraryId: subLib.id, folderId: null };
  }
  const earliest = libraries.find((l) => !l.unavailable);
  return earliest ? { libraryId: earliest.id, folderId: null } : null;
}

export function formatDestinationName(
  dest: SaveDestination | null,
  libraries: readonly ProtoLibrary[],
): string {
  if (!dest) return "尚未选定保存目标";
  const lib = libraries.find((l) => l.id === dest.libraryId);
  if (!lib) return "未打开的图库";
  if (dest.folderId === null) return `${lib.name} / 未归类`;
  const findPath = (nodes: readonly ProtoLibrary["folders"][number][], prefix = ""): string | null => {
    for (const n of nodes) {
      const path = prefix ? `${prefix} / ${n.name}` : n.name;
      if (n.id === dest.folderId) return path;
      const child = findPath(n.children, path);
      if (child) return child;
    }
    return null;
  };
  const folderName = findPath(lib.folders) ?? "这个文件夹不在了";
  return `${lib.name} / ${folderName}`;
}

class ProtoStore {
  private state: ProtoState;
  private listeners = new Set<() => void>();
  private toast: ToastApi | null = null;
  private navHandlers: {
    openArtist?: (artist: Artist) => void;
    openLibraryWork?: (libraryId: string, workId: string, pageIndex: number) => void;
    selectWorks?: (workIds: string[]) => void;
  } = {};
  private promptSerial = 0;
  private batchRunId = 0;
  private libSerial = 5;
  private pendingOpenRequest: OpenInKinshoko | null = null;

  constructor() {
    const initialWorks = createInitialWorks();
    const works = new Map<string, ProtoWork>();
    for (const w of initialWorks) works.set(w.id, w);

    const artists = new Map<string, ProtoArtist>();
    for (const a of createInitialArtists()) artists.set(a.userId, a);

    this.state = {
      works,
      workOrder: initialWorks.map((w) => w.id),
      artists,
      libraries: createInitialLibraries(),
      subscriptions: createInitialSubscriptions(),
      goneSubscriptions: [],
      pixivDestination: { libraryId: "L1", folderId: "F1" },
      subscriptionDestination: { libraryId: "L1", folderId: null },
      pendingDestinationPrompt: null,
      loginState: "loggedIn",
      safeMode: true,
      openTrayWorkId: null,
      measuringTrayWorkId: null,
      selectedIds: new Set(),
      busyMap: new Map(),
      batchJob: null,
      theme: "light",
      narrowPreview: false,
      wallRevision: 0,
      lastCheckedAt: Date.now() - 180_000,
      checking: false,
    };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ProtoState => this.state;

  private update = (patch: Partial<ProtoState> | ((prev: ProtoState) => ProtoState)): void => {
    this.state = typeof patch === "function" ? patch(this.state) : { ...this.state, ...patch };
    for (const l of this.listeners) l();
  };

  private getBatchHost(): BatchHost {
    return {
      getState: this.getSnapshot,
      update: this.update,
      mutateWork: this.mutateWork,
      addPagesToWork: this.addPagesToWork,
      selectWorks: (ids) => this.navHandlers.selectWorks?.(ids),
      nextRunId: () => ++this.batchRunId,
      currentRunId: () => this.batchRunId,
      computeFallbackDestination: () =>
        computePrefillDestination(this.state.libraries, this.state.subscriptionDestination),
      ensureDestination: (options) => this.ensureDestination(options),
      formatDestination: formatDestinationName,
    };
  }

  private getSubscriptionHost(): SubscriptionHost {
    return {
      getState: this.getSnapshot,
      update: this.update,
      toast: () => this.toast,
      showExpiredError: this.showExpiredError,
    };
  }

  registerToast(toast: ToastApi | null): void {
    this.toast = toast;
  }

  registerNavigation(handlers: typeof this.navHandlers): void {
    this.navHandlers = handlers;
  }

  setSelectedIds(next: ReadonlySet<string>): void {
    this.update({ selectedIds: new Set(next) });
  }

  setOpenTrayWorkId(workId: string | null): void {
    if (this.state.openTrayWorkId === workId) return;
    this.update({ openTrayWorkId: workId });
  }

  setTheme(theme: "light" | "dark"): void {
    document.documentElement.dataset.theme = theme;
    this.update({ theme });
  }

  setNarrowPreview(narrowPreview: boolean): void {
    document.documentElement.dataset.protoNarrow = narrowPreview ? "true" : "";
    this.update({ narrowPreview });
  }

  setSafeMode(on: boolean): void {
    if (this.state.safeMode === on) return;
    this.update((prev) => ({
      ...prev,
      safeMode: on,
      wallRevision: prev.wallRevision + 1,
    }));
    void emit("safe-mode-setting", on);
  }

  setLoginState(loginState: "loggedIn" | "expired"): void {
    if (this.state.loginState === loginState) return;
    this.update({ loginState });
    void emit("subscription-status", this.buildSubscriptionStatus());
  }

  triggerSignIn = (): void => {
    this.setLoginState("loggedIn");
    this.toast?.show({ title: "已重新登录 pixiv", tone: "success" });
  };

  resetPixivDestination(): void {
    this.update({ pixivDestination: null });
    void emit("workspace-changed", this.buildWorkspaceStatus());
    this.toast?.show({ title: "已清空记住的保存目标，下次收藏或收图将弹窗确认" });
  }

  setOfflineRememberedDestination(): void {
    this.update({ pixivDestination: { libraryId: "L4", folderId: null } });
    this.toast?.show({ title: "已将记住的保存目标设为离线图库「旧归档」" });
  }

  resetDemoSamples(): void {
    const freshWorks = createInitialWorks();
    const map = new Map<string, ProtoWork>();
    for (const w of freshWorks) map.set(w.id, w);
    this.batchRunId += 1;
    this.update((prev) => ({
      ...prev,
      works: map,
      selectedIds: new Set(),
      openTrayWorkId: null,
      batchJob: null,
      wallRevision: prev.wallRevision + 1,
    }));
    this.toast?.show({ title: "已重置全部作品示例状态" });
  }

  setSubscriptionDestination(dest: SaveDestination): void {
    this.update({ subscriptionDestination: { libraryId: dest.libraryId, folderId: null } });
  }

  setPixivDestination(dest: SaveDestination): void {
    this.update({ pixivDestination: { ...dest } });
  }

  buildSubscriptionStatus(): SubscriptionStatus {
    return buildSubscriptionStatusFromState(this.state);
  }

  buildWorkspaceStatus() {
    return buildWorkspaceStatusFromState(this.state);
  }

  createProtoLibrary(parent: string, name: string): { id: string; name: string; root: string } {
    const id = `L${this.libSerial++}`;
    const trimmed = name.trim() || "新建图库";
    const sep = parent.endsWith("\\") || parent.endsWith("/") ? "" : "\\";
    const root = `${parent}${sep}${trimmed}`;
    const nextLib: ProtoLibrary = {
      id,
      name: trimmed,
      root,
      unavailable: false,
      folders: [],
      unassignedCount: 0,
    };
    this.update((prev) => ({
      ...prev,
      libraries: [...prev.libraries, nextLib],
    }));
    void emit("workspace-changed", this.buildWorkspaceStatus());
    return { id, name: trimmed, root };
  }

  toggleLibraryUnavailable(libraryId: string, unavailable: boolean): void {
    toggleLibraryUnavailableOp(this.getSubscriptionHost(), libraryId, unavailable);
  }

  private setWorkBusy(workId: string, patch: Partial<WorkBusy>): void {
    this.update((prev) => {
      const next = new Map(prev.busyMap);
      const cur = next.get(workId) ?? {};
      const merged: WorkBusy = { ...cur, ...patch };
      if (!merged.bookmark && !merged.unbookmark && !merged.collect) next.delete(workId);
      else next.set(workId, merged);
      return { ...prev, busyMap: next };
    });
  }

  private mutateWork = (workId: string, updater: (w: ProtoWork) => ProtoWork): void => {
    this.update((prev) => {
      const cur = prev.works.get(workId);
      if (!cur) return prev;
      const next = new Map(prev.works);
      next.set(workId, updater(cur));
      return { ...prev, works: next };
    });
  };

  private addPagesToWork = (workId: string, libraryId: string, pages: number[]): void => {
    this.mutateWork(workId, (w) => {
      if (w.kind === "animation") return w;
      const existing = new Set(w.collectedByLibrary[libraryId] ?? []);
      for (const p of pages) {
        if (p >= 0 && p < w.pages.length) existing.add(p);
      }
      return {
        ...w,
        collectedByLibrary: {
          ...w.collectedByLibrary,
          [libraryId]: [...existing].sort((a, b) => a - b),
        },
      };
    });
  };

  private showExpiredError = (prefix: string): void => {
    this.toast?.error(`${prefix}：pixiv 登录已失效`, {
      action: { label: "重新登录", onClick: this.triggerSignIn },
    });
  };

  ensureDestination(options: {
    forcePrompt?: boolean;
    title: string;
    summary?: string;
  }): Promise<SaveDestination | null> {
    const cur = this.state.pixivDestination;
    if (!options.forcePrompt && isDestinationUsable(cur, this.state.libraries)) {
      return Promise.resolve(cur);
    }
    const initial =
      cur && !options.forcePrompt
        ? cur
        : cur && isDestinationUsable(cur, this.state.libraries)
          ? cur
          : computePrefillDestination(this.state.libraries, this.state.subscriptionDestination);

    return new Promise((resolve) => {
      const id = ++this.promptSerial;
      this.update({
        pendingDestinationPrompt: {
          id,
          title: options.title,
          summary: options.summary,
          initial,
          resolve: (chosen) => {
            this.update({ pendingDestinationPrompt: null });
            if (chosen) this.setPixivDestination(chosen);
            resolve(chosen);
          },
        },
      });
    });
  }

  async ensurePageDimensionsMeasured(workId: string): Promise<void> {
    const work = this.state.works.get(workId);
    if (!work || !work.pages.some((p) => !p.dimensionsMeasured)) return;
    this.update({ measuringTrayWorkId: workId });
    await sleep(240);
    this.mutateWork(workId, (w) => ({
      ...w,
      pages: w.pages.map((p) => ({ ...p, dimensionsMeasured: true })),
    }));
    this.update({ measuringTrayWorkId: null });
  }

  async runPrimaryAction(workId: string, sourceEl?: Element | null): Promise<void> {
    const work = this.state.works.get(workId);
    if (!work) return;
    const model = deriveWorkModel(work, this.state.busyMap.get(workId), this.state.libraries);
    if (model.busyAny || !model.primaryIntent) return;

    if (model.primaryIntent === "bookmarkOnly") {
      await this.bookmarkOnly(workId);
      return;
    }

    if (model.primaryIntent === "collectOnly") {
      const dest = await this.ensureDestination({
        title: "收进哪里",
        summary: model.isMultiPage ? `${work.title}  补收其余 ${model.missingCount} 页` : work.title,
      });
      if (!dest) return;
      await this.executeCollect(workId, model.missingPages, dest, false, sourceEl);
      return;
    }

    // favoriteAndCollect：先确定保存目标；取消时两样都不做
    const dest = await this.ensureDestination({
      title: "收进哪里",
      summary: model.isMultiPage ? `${work.title}  共 ${model.totalPages} 页` : work.title,
    });
    if (!dest) return;
    await this.executeFavoriteAndCollect(workId, model.missingPages, dest, sourceEl);
  }

  async bookmarkOnly(workId: string, clearFailureOnSuccess = false): Promise<void> {
    const work = this.state.works.get(workId);
    if (!work) return;
    const busy = this.state.busyMap.get(workId);
    if (busy?.bookmark || busy?.unbookmark) return;

    const prevBookmarked = work.bookmarked;
    const prevPrivate = work.bookmarkPrivate;
    this.setWorkBusy(workId, { bookmark: true });
    this.mutateWork(workId, (w) => ({ ...w, bookmarked: true, bookmarkPrivate: w.explicit }));

    await sleep(150);

    const latest = this.state.works.get(workId);
    if (this.state.loginState === "expired") {
      this.mutateWork(workId, (w) => ({ ...w, bookmarked: prevBookmarked, bookmarkPrivate: prevPrivate }));
      this.setWorkBusy(workId, { bookmark: false });
      this.showExpiredError("无法加入 pixiv 收藏");
      return;
    }

    if (!clearFailureOnSuccess && latest?.simulatedFailure === "bookmark_fail") {
      this.mutateWork(workId, (w) => ({ ...w, bookmarked: prevBookmarked, bookmarkPrivate: prevPrivate }));
      this.setWorkBusy(workId, { bookmark: false });
      this.toast?.error("无法加入 pixiv 收藏：网络响应超时", {
        action: { label: "重试收藏", onClick: () => void this.bookmarkOnly(workId, true) },
      });
      return;
    }

    if (clearFailureOnSuccess && latest?.simulatedFailure === "bookmark_fail") {
      this.mutateWork(workId, (w) => ({ ...w, simulatedFailure: null }));
    }
    this.setWorkBusy(workId, { bookmark: false });
  }

  async unbookmarkWork(workId: string): Promise<void> {
    const work = this.state.works.get(workId);
    if (!work) return;
    const busy = this.state.busyMap.get(workId);
    if (busy?.bookmark || busy?.unbookmark) return;

    const prevBookmarked = work.bookmarked;
    const prevPrivate = work.bookmarkPrivate;
    this.setWorkBusy(workId, { unbookmark: true });
    this.mutateWork(workId, (w) => ({ ...w, bookmarked: false }));

    await sleep(140);

    if (this.state.loginState === "expired") {
      this.mutateWork(workId, (w) => ({ ...w, bookmarked: prevBookmarked, bookmarkPrivate: prevPrivate }));
      this.setWorkBusy(workId, { unbookmark: false });
      this.showExpiredError("无法取消 pixiv 收藏");
      return;
    }

    this.setWorkBusy(workId, { unbookmark: false });
    // Q1：绝不夹带「也移到回收站」，纯提示图库里的图仍保留 + 撤销
    this.toast?.show({
      title: "已取消 pixiv 收藏",
      description: "图库里的图仍保留",
      tone: "success",
      action: { label: "撤销", onClick: () => void this.bookmarkOnly(workId, true) },
    });
  }

  async collectWorksOrPages(options: {
    workId: string;
    pages: number[] | null;
    again?: boolean;
    forceChoose?: boolean;
    sourceEl?: Element | null;
  }): Promise<boolean> {
    const work = this.state.works.get(options.workId);
    if (!work || work.kind === "animation") return false;
    const busy = this.state.busyMap.get(options.workId);
    if (busy?.collect) return false;

    const model = deriveWorkModel(work, busy, this.state.libraries);
    const targetPages =
      options.pages !== null
        ? options.pages
        : options.again
          ? work.pages.map((p) => p.index)
          : model.missingPages;

    if (!options.again && targetPages.length === 0) return true;

    const dest = await this.ensureDestination({
      forcePrompt: options.forceChoose,
      title: options.forceChoose ? "收到别处" : "收进哪里",
      summary:
        options.pages && options.pages.length === 1
          ? `${work.title}  第 ${options.pages[0]! + 1} / ${work.pages.length} 页`
          : work.title,
    });
    if (!dest) return false;

    return this.executeCollect(options.workId, targetPages, dest, !!options.again, options.sourceEl);
  }

  private async executeCollect(
    workId: string,
    pages: number[],
    dest: SaveDestination,
    again: boolean,
    sourceEl?: Element | null,
    clearFailureOnSuccess = false,
  ): Promise<boolean> {
    this.setWorkBusy(workId, { collect: true });
    await sleep(160);

    const work = this.state.works.get(workId);
    if (!work) {
      this.setWorkBusy(workId, { collect: false });
      return false;
    }

    if (this.state.loginState === "expired") {
      this.setWorkBusy(workId, { collect: false });
      this.showExpiredError("无法收进图库");
      return false;
    }

    if (!clearFailureOnSuccess && work.simulatedFailure === "collect_fail") {
      this.setWorkBusy(workId, { collect: false });
      this.toast?.error("无法收进图库：原图下载超时", {
        action: {
          label: "重试收图",
          onClick: () => void this.executeCollect(workId, pages, dest, again, sourceEl, true),
        },
      });
      return false;
    }

    if (clearFailureOnSuccess && work.simulatedFailure === "collect_fail") {
      this.mutateWork(workId, (w) => ({ ...w, simulatedFailure: null }));
    }

    this.addPagesToWork(workId, dest.libraryId, pages);
    this.setWorkBusy(workId, { collect: false });
    flyToLibrary(sourceEl);
    if (again) {
      this.toast?.show({
        title: `已再收一次到「${formatDestinationName(dest, this.state.libraries)}」`,
        tone: "success",
      });
    }
    return true;
  }

  private async executeFavoriteAndCollect(
    workId: string,
    pages: number[],
    dest: SaveDestination,
    sourceEl?: Element | null,
  ): Promise<void> {
    const work = this.state.works.get(workId);
    if (!work) return;

    const prevBookmarked = work.bookmarked;
    const prevPrivate = work.bookmarkPrivate;
    this.setWorkBusy(workId, { bookmark: true, collect: true });
    this.mutateWork(workId, (w) => ({ ...w, bookmarked: true, bookmarkPrivate: w.explicit }));

    await sleep(180);

    const latest = this.state.works.get(workId);
    if (!latest) {
      this.setWorkBusy(workId, { bookmark: false, collect: false });
      return;
    }

    if (this.state.loginState === "expired") {
      this.mutateWork(workId, (w) => ({ ...w, bookmarked: prevBookmarked, bookmarkPrivate: prevPrivate }));
      this.setWorkBusy(workId, { bookmark: false, collect: false });
      this.showExpiredError("无法完成收藏");
      return;
    }

    if (latest.simulatedFailure === "rate_limit_429") {
      this.mutateWork(workId, (w) => ({ ...w, bookmarked: prevBookmarked, bookmarkPrivate: prevPrivate }));
      this.setWorkBusy(workId, { bookmark: false, collect: false });
      this.toast?.error("无法收藏：pixiv 限制了请求次数，请稍后再试");
      return;
    }

    if (latest.simulatedFailure === "bookmark_fail") {
      this.mutateWork(workId, (w) => ({ ...w, bookmarked: prevBookmarked, bookmarkPrivate: prevPrivate }));
      this.addPagesToWork(workId, dest.libraryId, pages);
      this.setWorkBusy(workId, { bookmark: false, collect: false });
      flyToLibrary(sourceEl);
      this.toast?.error("已收进图库，但无法加入 pixiv 收藏：网络响应超时", {
        action: { label: "重试收藏", onClick: () => void this.bookmarkOnly(workId, true) },
      });
      return;
    }

    if (latest.simulatedFailure === "collect_fail") {
      this.setWorkBusy(workId, { bookmark: false, collect: false });
      this.toast?.error("已在 pixiv 收藏，但未能收进图库：原图下载超时", {
        action: {
          label: "重试收图",
          onClick: () => void this.executeCollect(workId, pages, dest, false, sourceEl, true),
        },
      });
      return;
    }

    this.addPagesToWork(workId, dest.libraryId, pages);
    this.setWorkBusy(workId, { bookmark: false, collect: false });
    flyToLibrary(sourceEl);
  }

  startBatch(items: BatchTaskItem[], mode: BatchMode, forceChoose = false): Promise<void> {
    return startBatchJob(this.getBatchHost(), items, mode, forceChoose);
  }

  stopBatch(): void {
    stopBatchJob(this.getBatchHost());
  }

  retryBatchRemaining(): void {
    retryBatchJobRemaining(this.getBatchHost());
  }

  dismissBatch(): void {
    dismissBatchJob(this.getBatchHost());
  }

  selectBatchFailures(): void {
    selectBatchJobFailures(this.getBatchHost());
  }

  toggleFollowArtist(artistId: string, on: boolean, undoSubSnapshot?: ProtoSubscription): Promise<void> {
    return toggleFollowArtistOp(this.getSubscriptionHost(), artistId, on, undoSubSnapshot);
  }

  unsubscribeKeepFollow(subscriptionId: string): void {
    unsubscribeKeepFollowOp(this.getSubscriptionHost(), subscriptionId);
  }

  restoreSubscriptions(subs: readonly ProtoSubscription[]): void {
    restoreSubscriptionsOp(this.getSubscriptionHost(), subs);
  }

  setSubscriptionsLibrary(subscriptionIds: readonly string[], libraryId: string, newLibName?: string): void {
    setSubscriptionsLibraryOp(this.getSubscriptionHost(), subscriptionIds, libraryId, newLibName);
  }

  toggleRankingSubscription(period: RankingPeriod, on: boolean): void {
    toggleRankingSubscriptionOp(this.getSubscriptionHost(), period, on);
  }

  toggleBookmarksSubscription(on: boolean): void {
    toggleBookmarksSubscriptionOp(this.getSubscriptionHost(), on);
  }

  updateSubscriptionOptions(
    id: string,
    includeExplicit: boolean,
    includeManga: boolean,
    top: number | null,
  ): Subscription | null {
    return updateSubscriptionOptionsOp(this.getSubscriptionHost(), id, includeExplicit, includeManga, top);
  }

  openArtist(artist: Artist): void {
    this.navHandlers.openArtist?.(artist);
  }

  viewWorkInLibrary(libraryId: string, workId: string, pageIndex = 0): void {
    this.pendingOpenRequest = {
      kind: "reference",
      libraryId,
      imageId: workPageId(workId, pageIndex),
    };
    this.navHandlers.openLibraryWork?.(libraryId, workId, pageIndex);
    void emit("open-in-kinshoko", null);
  }

  consumeOpenRequest(): OpenInKinshoko | null {
    const req = this.pendingOpenRequest;
    this.pendingOpenRequest = null;
    return req;
  }

  listCollectedLibraryCards(libraryFilter: string | null, safeMode: boolean) {
    return listCollectedLibraryCardsFromState(this.state, libraryFilter, safeMode);
  }

  filterWorksForPlace(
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
    return filterWorksForPlaceFromState(this.state, place, options);
  }
}

export const protoStore = new ProtoStore();
