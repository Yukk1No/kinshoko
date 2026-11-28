import { emit } from "@tauri-apps/api/event";
import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type { Artist } from "../../../src/bindings/Artist";
import type { SaveDestination } from "../../../src/bindings/SaveDestination";
import type { SubscriptionPreview } from "../../../src/bindings/SubscriptionPreview";
import type { WorkspaceCard } from "../../../src/bindings/WorkspaceCard";
import type { WorkspaceQuery } from "../../../src/bindings/WorkspaceQuery";
import { parseWorkPageId, workPageId } from "./artwork";
import { protoStore } from "./store";
import type { ProtoWork } from "./types";

type Args = Record<string, unknown>;
type Reply = (args: Args) => unknown;

export const PROTO_WALL_SCOPE_PREFIX = "__proto_sub__:";

const tag = (id: string, name: string, count: number) => ({
  tag: { id, namespace: "general", name, untranslated: false, hasExternal: true },
  count,
});

const groups = [
  { id: "g-hair", name: "光影", namespace: null, tags: [tag("t1", "逆光", 38), tag("t2", "夜景", 24)] },
  { id: "g-pose", name: "结构", namespace: null, tags: [tag("t3", "手部", 19), tag("t4", "和服", 16)] },
];

const settings = {
  autostart: false,
  shortcuts: [],
  showApproxSource: false,
  forceSrgb: false,
  forceSrgbInEffect: false,
  runLog: false,
  keepSelectionOnSafeMode: false,
  pinEdgeContrast: false,
  safeModeScope: "questionable",
  tagDisplay: { style: "bands", high: 0.8, low: 0.4 },
  inspectorOpen: false,
  inspectorWidth: 320,
  updateChannel: "stable",
  viewerBackground: "mid",
};

function buildSubscriptionWallCards(libraryId: string, safeMode: boolean): WorkspaceCard[] {
  const key = libraryId.slice(PROTO_WALL_SCOPE_PREFIX.length);
  // key format: following | recommended | ranking:<period> | bookmarks:<pub|priv>:<0|1> | artist:<id>:<illust|manga> | search:<word>
  const [kind, arg1, arg2] = key.split(":");
  let works: ProtoWork[];
  if (kind === "following") {
    const f = protoStore.filterWorksForPlace("following", { section: "following" });
    const r = protoStore.filterWorksForPlace("following", { section: "recommended" });
    works = [...f, ...r];
  } else if (kind === "recommended") {
    works = protoStore.filterWorksForPlace("recommended", {});
  } else if (kind === "ranking") {
    works = protoStore.filterWorksForPlace("ranking", { rankingPeriod: (arg1 as "day" | "week" | "month") ?? "day" });
  } else if (kind === "bookmarks") {
    works = protoStore.filterWorksForPlace("bookmarks", {
      bookmarkVisibility: arg1 === "private" ? "private" : "public",
      onlyUncollected: arg2 === "1",
    });
  } else if (kind === "artist") {
    works = protoStore.filterWorksForPlace("artists", {
      artistId: arg1,
      artistKind: arg2 === "manga" ? "manga" : "illust",
    });
  } else if (kind === "search") {
    works = protoStore.filterWorksForPlace("following", { searchText: decodeURIComponent(arg1 ?? "") });
  } else {
    works = [];
  }

  return works
    .filter((w) => !(safeMode && w.explicit))
    .map((w): WorkspaceCard => {
      const firstPageId = workPageId(w.id, 0);
      const p0 = w.pages[0]!;
      const base: WorkspaceCard = {
        id: firstPageId,
        width: p0.width,
        height: p0.height,
        adult: w.explicit,
        libraryId,
        imageId: firstPageId,
        sources: [
          {
            libraryId,
            libraryName: "pixiv",
            imageId: firstPageId,
            unavailable: null,
            matches: true,
            deleted: false,
          },
        ],
      };
      if (w.pages.length > 1) {
        base.set = {
          key: w.id,
          pages: w.pages.map((p) => {
            const pid = workPageId(w.id, p.index);
            return {
              id: pid,
              width: p.width,
              height: p.height,
              adult: w.explicit || p.explicit,
              libraryId,
              imageId: pid,
              sources: [
                {
                  libraryId,
                  libraryName: "pixiv",
                  imageId: pid,
                  unavailable: null,
                  matches: true,
                  deleted: false,
                },
              ],
            };
          }),
        };
      }
      return base;
    });
}

const replies: Record<string, Reply> = {
  app_info: () => ({ productName: "Kinshoko", version: "原型 #737" }),
  open_last_library: () => {
    const first = protoStore.getSnapshot().libraries[0]!;
    return { id: first.id, name: first.name, root: first.root };
  },
  current_library: () => {
    const first = protoStore.getSnapshot().libraries[0]!;
    return { id: first.id, name: first.name, root: first.root };
  },
  registered_libraries: () =>
    protoStore.getSnapshot().libraries.map((lib) => ({
      library: { id: lib.id, name: lib.name, root: lib.root },
      unavailable: lib.unavailable ? { code: "notFound" } : null,
    })),
  workspace_status: () => protoStore.buildWorkspaceStatus(),
  workspace_directories: () => {
    const s = protoStore.getSnapshot();
    return {
      status: protoStore.buildWorkspaceStatus(),
      registrationOrder: s.libraries.map((l) => l.id),
      providers: s.libraries.map((lib) => ({
        registration: {
          library: { id: lib.id, name: lib.name, root: lib.root },
          unavailable: lib.unavailable ? { code: "notFound" } : null,
        },
        unassigned: lib.unassignedCount,
        descendants: {},
        sidebar: lib.unavailable
          ? null
          : {
              all: lib.unassignedCount + lib.folders.reduce((acc, f) => acc + f.count, 0),
              trash: 0,
              folders: lib.folders,
            },
      })),
    };
  },
  workspace_sidebar: (args) => {
    const lib = protoStore.getSnapshot().libraries.find((l) => l.id === args.libraryId);
    if (!lib || lib.unavailable) return { all: 0, trash: 0, folders: [] };
    return {
      all: lib.unassignedCount + lib.folders.reduce((acc, f) => acc + f.count, 0),
      trash: 0,
      folders: lib.folders,
    };
  },
  workspace_browse: (args) => {
    const query = args.query as WorkspaceQuery;
    const safe = (args.safeMode as boolean) ?? protoStore.getSnapshot().safeMode;
    const scope = query.scope;
    const status = protoStore.buildWorkspaceStatus();

    if (scope.kind === "library" && scope.libraryId.startsWith(PROTO_WALL_SCOPE_PREFIX)) {
      const cards = buildSubscriptionWallCards(scope.libraryId, safe);
      const images = cards.reduce((acc, c) => acc + (c.set ? c.set.pages.length : 1), 0);
      return { cards, nextCursor: null, total: cards.length, images, status };
    }

    const libFilter = scope.kind === "library" ? scope.libraryId : null;
    const raw = protoStore.listCollectedLibraryCards(libFilter, safe);
    const cards: WorkspaceCard[] = raw.map((c) => ({
      id: c.id,
      width: c.width,
      height: c.height,
      adult: c.adult,
      libraryId: c.libraryId,
      imageId: c.imageId,
      sources: c.sources,
    }));
    return { cards, nextCursor: null, total: cards.length, images: cards.length, status };
  },
  workspace_card: (args) => {
    const libraryId = String(args.libraryId ?? "");
    const imageId = String(args.imageId ?? "");
    const safe = Boolean(args.safeMode);
    const hit = protoStore.listCollectedLibraryCards(null, safe).find((c) => c.imageId === imageId);
    if (hit) {
      const card: WorkspaceCard = {
        id: hit.id,
        width: hit.width,
        height: hit.height,
        adult: hit.adult,
        libraryId: hit.libraryId,
        imageId: hit.imageId,
        sources: hit.sources,
      };
      return card;
    }
    const parsed = parseWorkPageId(imageId);
    const work = protoStore.getSnapshot().works.get(parsed?.workId ?? imageId);
    const page = work?.pages[parsed?.pageIndex ?? 0] ?? work?.pages[0];
    return {
      id: imageId,
      width: page?.width ?? 900,
      height: page?.height ?? 1200,
      adult: work?.explicit ?? false,
      libraryId,
      imageId,
      sources: [],
    } satisfies WorkspaceCard;
  },
  image: (args) => {
    const imageId = String(args.imageId ?? "");
    const parsed = parseWorkPageId(imageId);
    const work = protoStore.getSnapshot().works.get(parsed?.workId ?? imageId);
    const pageIndex = parsed?.pageIndex ?? 0;
    const page = work?.pages[pageIndex] ?? work?.pages[0];
    const title = work
      ? work.pages.length > 1
        ? `${work.title}  ${pageIndex + 1} / ${work.pages.length}`
        : work.title
      : imageId;
    return {
      id: imageId,
      originalName: title,
      collectedAt: work?.postedAt ?? Date.now(),
      sourceLinks: work ? [`https://www.pixiv.net/artworks/${work.id}`] : [],
      width: page?.width ?? 900,
      height: page?.height ?? 1200,
      folders: [],
      note: { text: "", updatedAt: null },
      deletedAt: null,
      rating: { auto: work?.rating ?? "general", manual: null, effective: work?.rating ?? "general" },
      versions: { current: null, previous: [] },
      taggingFailure: null,
    };
  },
  catalog_image_tags: () => ({ tags: [], rejected: [] }),
  workspace_tag_groups: () => groups,
  shared_tag_groups: () => [],
  workspace_local_tags: (args) => args.ids,
  workspace_candidates: () => [],
  workspace_library_candidates: () => [],
  search_candidates: () => [],
  rating_candidates: () => [],
  workspace_resolve: () => ({ conditions: [] }),
  safe_mode: () => protoStore.getSnapshot().safeMode,
  set_safe_mode: (args) => {
    const on = Boolean(args.on);
    protoStore.setSafeMode(on);
    return on;
  },
  shell_settings: () => settings,
  change_setting: (args) => {
    const change = args.change as { kind?: string; background?: string } | undefined;
    if (change?.kind === "viewerBackground" && change.background) {
      settings.viewerBackground = change.background;
    }
    return settings;
  },
  ui_scale: () => 100,
  import_tasks: () => [],
  import_contains_eagle: () => false,
  save_memory: () => {
    const s = protoStore.getSnapshot();
    return {
      importDestination: s.pixivDestination,
      newLibraryParent: "D:\\参考",
      pixivDestination: s.pixivDestination,
      subscriptionDestination: s.subscriptionDestination,
    };
  },
  remember_pixiv_destination: (args) => {
    protoStore.setPixivDestination(args.destination as SaveDestination);
    return null;
  },
  remember_subscription_destination: (args) => {
    protoStore.setSubscriptionDestination(args.destination as SaveDestination);
    return null;
  },
  remember_new_library_parent: () => null,
  pictures_folder: () => "D:\\参考",
  pick_folder: () => "D:\\新参考库目录",
  create_library: (args) => protoStore.createProtoLibrary(String(args.parent ?? "D:\\参考"), String(args.name ?? "新图库")),
  create_library_unopened: (args) =>
    protoStore.createProtoLibrary(String(args.parent ?? "D:\\参考"), String(args.name ?? "新图库")),
  recovery: () => ({ interrupted: [], orphans: [], discardedStaging: 0 }),
  tagging_status: () => ({
    state: "idle",
    model: "PixAI Tagger v1.0",
    device: "gpu",
    gpu: null,
    tagged: 120,
    unknown: 0,
    failed: { count: 0, sample: [] },
  }),
  capture_history: () => [],
  take_collection_request: () => null,
  reference_groups: () => [],
  interface_language: () => "zh-CN",
  interface_language_choice: () => "zh-CN",
  subscription_status: () => protoStore.buildSubscriptionStatus(),
  subscriptions: () => [...protoStore.getSnapshot().subscriptions],
  subscription_previews: (args) => {
    const safe = Boolean(args.safeMode);
    const s = protoStore.getSnapshot();
    const out: SubscriptionPreview[] = [];
    for (const sub of s.subscriptions) {
      if (sub.target.kind !== "pixivArtist") continue;
      const uid = sub.target.userId;
      const artistWorks = [...s.works.values()].filter((w) => w.artistId === uid && !(safe && w.explicit));
      const images = artistWorks.slice(0, 4).map((w) => ({
        libraryId: sub.libraryId,
        imageId: workPageId(w.id, 0),
        explicit: w.explicit,
      }));
      const received = artistWorks.reduce(
        (acc, w) => acc + (w.collectedByLibrary[sub.libraryId]?.length ?? 0),
        0,
      );
      out.push({
        subscriptionId: sub.id,
        received: received || artistWorks.length,
        lastReceivedAt: artistWorks[0]?.postedAt ?? null,
        images,
      });
    }
    return out;
  },
  subscription_old_images: () => [],
  subscription_set_library: (args) => {
    const ids = (args.ids as string[]) ?? [];
    const libraryId = String(args.libraryId ?? "");
    protoStore.setSubscriptionsLibrary(ids, libraryId);
    return protoStore.getSnapshot().subscriptions.filter((s) => ids.includes(s.id));
  },
  subscription_set_options: (args) => {
    return protoStore.updateSubscriptionOptions(
      String(args.id ?? ""),
      Boolean(args.includeExplicit),
      Boolean(args.includeManga),
      (args.top as number | null) ?? null,
    );
  },
  subscription_mark_seen: () => null,
  subscription_login: () => {
    protoStore.triggerSignIn();
    return null;
  },
  subscription_check_now: () => {
    void emit("subscription-status", protoStore.buildSubscriptionStatus());
    return null;
  },
  subscription_find_artist: (args): Artist => {
    const raw = String(args.input ?? "").trim();
    const s = protoStore.getSnapshot();
    const found = [...s.artists.values()].find(
      (a) => a.userId === raw || a.name.toLowerCase().includes(raw.toLowerCase()),
    );
    if (found) return { userId: found.userId, name: found.name };
    return { userId: "A5", name: "水无月" };
  },
  subscription_following: (): Artist[] =>
    [...protoStore.getSnapshot().artists.values()]
      .filter((a) => a.followed)
      .map((a) => ({ userId: a.userId, name: a.name })),
  subscription_search_artists: (args) => {
    const word = String(args.word ?? "").trim().toLowerCase();
    const list = [...protoStore.getSnapshot().artists.values()].filter(
      (a) => !word || a.name.toLowerCase().includes(word) || a.userId.toLowerCase().includes(word),
    );
    return { artists: list.map((a) => ({ userId: a.userId, name: a.name, followed: a.followed })), next: null };
  },
  take_open_request: () => protoStore.consumeOpenRequest(),
  double_click: () => ({ intervalMs: 500, width: 8, height: 8 }),
  plan_legacy_names: () => ({ plan: { libraries: [], entries: [], groups: [] }, libraries: [] }),
  update_status: () => ({ state: "upToDate" }),
  backup_status: () => ({
    plan: { target: null, selection: { kind: "all" }, lastSuccess: null, lastSnapshot: null, lastFailure: null, due: false },
    running: null,
    lastReport: null,
  }),
  log_timing: () => null,
  log_frontend: () => null,
  runtime_status: () => ({ webview2: "131.0", assessment: { problems: [] } }),
};

export function installBackend() {
  mockWindows("main");
  mockConvertFileSrc("windows");
  mockIPC(
    async (command, args) => {
      const name = command.replace(/^plugin:[^|]+\|/, "");
      const reply = replies[name];
      if (reply) return reply((args ?? {}) as Args);
      if (command.startsWith("plugin:") && !command.startsWith("plugin:library|") && !command.startsWith("plugin:desktop|")) {
        if (/is_|has_/.test(name)) return false;
        if (name === "scale_factor") return window.devicePixelRatio;
        return null;
      }
      console.warn("[proto-737] unhandled command:", command, args);
      return null;
    },
    { shouldMockEvents: true },
  );
}
