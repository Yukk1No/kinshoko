import { createRoot } from "react-dom/client";
import { installBackend, replies, missing } from "../design/prototype/main-window-material/backend";
const query = new URLSearchParams(location.search);
const theme = query.get("theme") || "light";
Object.assign(document.documentElement.dataset, { view: "main", variant: "now", theme });
const label = "山间的晨雾与松枝逆光练习_远景层次与水面反光_春夏配色对照_第二轮修订";
const size = { width: 2400, height: 1600 };
const card = (n) => {
  const id = "p" + n;
  return {
    id,
    ...size,
    adult: false,
    libraryId: "L1",
    imageId: id,
    sources: [
      { libraryId: "L1", libraryName: "工作参考", imageId: id, unavailable: null, matches: true, deleted: false },
    ],
  };
};
const cards = [
  card(1),
  { ...card(2), set: { key: "pixiv:42", pages: [card(2), card(3), card(4)] } },
  ...Array.from({ length: 32 }, (_, i) => card(i + 5)),
];
const base = replies.workspace_browse,
  settings = replies.shell_settings;
const dirs = replies.workspace_directories;
const count = query.has("empty") ? 0 : 36;
const sidebar = (id) => ({
  all: id === "L1" ? count : 0,
  trash: 0,
  folders: id === "L1" && count ? [{ id: "F4", name: "光影", count, children: [] }] : [],
});
const page = (n, id) => {
  const url = "https://i.pximg.net/sample/" + id + "/p" + n + "/";
  return { sourcePage: n - 1, preview: url + "small", large: url + "large", original: url + "full" };
};
const work = (id) => ({
  id,
  kind: "illustration",
  title: label,
  artist: { userId: "17", name: "样例画师" },
  tags: [],
  explicit: false,
  ...size,
  pages: [1, 2, 3].map((n) => page(n, id)),
  pageCount: 3,
  pagesComplete: true,
  postedAt: 1764273600000,
  bookmarked: false,
  followed: false,
  pageUrl: "https://example.invalid/" + id,
});
const works = [work("42"), work("43")];
const sync = { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null };
const calls = [];
Object.assign(replies, {
  workspace_sidebar: ({ libraryId }) => sidebar(libraryId),
  workspace_directories: () => {
    const d = dirs();
    return {
      ...d,
      providers: d.providers.map((p) => ({ ...p, unassigned: 0, sidebar: sidebar(p.registration.library.id) })),
    };
  },
  shell_settings: () => ({ ...settings(), viewerBackground: query.get("ground") || "mid" }),
  workspace_browse: (args) => ({
    ...base(args),
    cards: query.has("empty") ? [] : cards,
    total: query.has("empty") ? 0 : cards.length,
  }),
  desk_reference_groups: () => ({ onDesk: null, favorites: [], recent: [], older: [] }),
  image_set_tags: () => [],
  workspace_top_tags: () => [],
  selection_overview: () => ({ tags: [], folders: [], ratings: [] }),
  image: ({ imageId: id }) => ({
    id,
    originalName: label + "_p" + (1000 + Number(id.slice(1)) - 1) + ".png",
    ...size,
    collectedAt: 1764273600000,
    sourceLinks: [],
    versions: { previous: null, newer: [] },
    taggingFailure: null,
    folders: [{ id: "F4", name: "光影" }],
    note: { manual: "对照近景枝条与远山的明度。", sources: [] },
    deletedAt: null,
    rating: { imageId: id, suggested: null, manual: null, effective: null },
  }),
  catalog_image_tags: ({ imageId }) => ({ image: { imageId, tags: [], rejected: [] }, identities: [] }),
  capture_history: () => [
    { id: "p2", ...size, createdAt: 1764273600000, pinned: false, collected: [], collectionState: "uncollected" },
  ],
  subscription_status: () => ({
    enabled: true,
    login: { state: "loggedIn", account: { userId: "90", name: "样例", explicitAllowed: false, avatar: "" } },
    signingIn: false,
    checking: false,
    newCount: 0,
    backoffUntil: null,
  }),
  artist_directory_read: ({ safeMode }) => ({ context: { ownerUserId: "90", safeMode }, revision: 1, rows: [], sync }),
  artist_directory_sync: () => sync,
  subscription_old_images: () => [],
  subscriptions: () => [],
  subscription_browse: () => ({ works, next: null }),
  subscription_collected: () => [],
});
for (const [name, reply] of Object.entries(replies))
  replies[name] = (args) => {
    calls.push([name, args.imageId || null]);
    return reply(args);
  };
installBackend();
window.__TAURI_INTERNALS__.convertFileSrc = (_, protocol) => "/sample/" + protocol + "/";
window.sample = { missing, calls };
await import("../src/styles.css");
const [{ App }, { RuntimeProvider }, { TipProvider }, { followInterfaceLanguage }, { loadWindowText }] =
  await Promise.all([
    import("../src/App"),
    import("../src/RuntimeSupport"),
    import("../src/ui/Tip"),
    import("../src/i18n"),
    import("../src/i18n/bundles"),
  ]);
await loadWindowText("main");
followInterfaceLanguage();
createRoot(document.getElementById("root")).render(
  <TipProvider>
    <RuntimeProvider>
      <App />
    </RuntimeProvider>
  </TipProvider>,
);
