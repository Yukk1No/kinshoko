// #737 原型的假后端（从 main-window-material 的假后端改来）：正式程序的界面照常运行，Tauri 命令按命令名回答样本数据。
// 订阅页的作品墙用的是真实图片墙，浏览请求在这里换成 pixiv 作品（data.ts）。不保存任何东西，不联网。
import { emit } from "@tauri-apps/api/event";
import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { findPage, works } from "./data";

type Args = Record<string, unknown>;
type Reply = (args: Args) => unknown;

const libraries = [
  { id: "L1", name: "工作参考", root: "D:\\参考\\工作参考" },
  { id: "L2", name: "私人收藏", root: "E:\\私人收藏" },
];
const registrations = libraries.map((library) => ({ library, unavailable: null }));
const status = { revision: "prototype", libraries: registrations };

type Folder = { id: string; name: string; count: number; children: Folder[] };
const folder = (id: string, name: string, count: number, children: Folder[] = []): Folder => ({ id, name, count, children });
/** 第八轮看层级要有第三层：C4f、C4g 里“发型”下面多两个文件夹。 */
const params = new URLSearchParams(location.search);
const notices = false;
const deep = true;
const sidebars: Record<string, { all: number; trash: number; folders: Folder[] }> = {
  L1: {
    all: 1284, trash: 12,
    folders: [
      folder("F1", "人物", 412, [folder("F11", "发型", 96, deep ? [folder("F111", "长发", 52), folder("F112", "短发", 31)] : []), folder("F12", "表情", 58), folder("F13", "手", 133)]),
      folder("F2", "服装", 207, [folder("F21", "制服", 64), folder("F22", "和服", 41)]),
      folder("F3", "背景", 318),
      folder("F4", "光影", 126),
      folder("F5", "构图", 89),
    ],
  },
  L2: { all: 356, trash: 0, folders: [folder("G1", "色彩", 120), folder("G2", "质感", 77)] },
};

const language = {
  choice: "system",
  current() {
    return this.choice === "system" ? (params.get("lang") === "en" ? "en" : "zh-CN") : this.choice;
  },
};

/** 样张的宽高；编号决定色块的颜色（见 vite.config.ts）。 */
const shapes = [[3, 4], [4, 3], [1, 1], [2, 3], [16, 9], [3, 5], [5, 4], [3, 4], [9, 16], [4, 5], [1, 1], [7, 5]];
const cards = Array.from({ length: 96 }, (_, index) => {
  const [w, h] = shapes[index % shapes.length];
  const width = w * 300, height = h * 300;
  const imageId = `p${index + 1}-${width}x${height}`;
  return {
    id: imageId, width, height, adult: false, libraryId: "L1", imageId,
    sources: [{ libraryId: "L1", libraryName: "工作参考", imageId, unavailable: null, matches: true, deleted: false }],
  };
});

const tag = (id: string, name: string, count: number) => ({ tag: { id, namespace: "general", name, untranslated: false, hasExternal: true }, count });
export const groups = [
  { id: "g-hair", name: "发色", namespace: null, tags: [tag("t1", "蓝发", 86), tag("t2", "银发", 64), tag("t3", "黑发", 211), tag("t4", "金发", 97)] },
  { id: "g-eyes", name: "瞳色", namespace: null, tags: [tag("t5", "蓝瞳", 132), tag("t6", "红瞳", 71), tag("t7", "金瞳", 40)] },
  { id: "g-light", name: "光线", namespace: null, tags: [tag("t8", "逆光", 58), tag("t9", "侧光", 44)] },
  { id: "g-pose", name: "姿势", namespace: null, tags: [tag("t10", "坐姿", 120), tag("t11", "回头", 37)] },
];

/** 榜单：日榜、周榜、月榜各排一个不同的顺序（假的）。 */
function rankingOf(period: string) {
  const shift = (period.startsWith("r18-") ? 17 : 0) + (period.endsWith("week") ? 13 : period.endsWith("month") ? 29 : 5);
  return works.map((_, i) => works[(i * 7 + shift) % works.length]);
}

/** 浏览请求：pixiv 作品换成图片墙的卡片。多页作品叠成一摞（stackSets），卡片本身是第一页。 */
function pixivBrowse(args: Args) {
  const query = args.query as { scope: { kind: string; scope?: { kind: string; id?: string } }; stackSets: boolean };
  const id = query.scope.scope?.id ?? "";
  // 图片页照旧是图库里的样张。
  if (!id.startsWith("pixiv:")) return { cards, nextCursor: null, total: cards.length, status };
  const list = id.startsWith("pixiv:artist:")
    ? (() => {
        // pixiv:artist:<id>[:manga]
        const [artistId, type] = id.slice("pixiv:artist:".length).split(":");
        return works.filter((w) => w.artist.id === artistId && (type === "manga" ? w.kind === "manga" : w.kind !== "manga"));
      })()
    : id === "pixiv:bookmarks" ? works.filter((w) => w.bookmarked)
    : id === "pixiv:bookmarks:missing" ? works.filter((w) => w.bookmarked && w.kind !== "ugoira" && w.got.size < w.pages.length)
    : id.startsWith("pixiv:ranking:") ? rankingOf(id.slice("pixiv:ranking:".length))
    : works;
  const card = (p: { id: string; w: number; h: number }) => ({
    id: p.id, width: p.w, height: p.h, adult: false, libraryId: "PX", imageId: p.id,
    sources: [{ libraryId: "PX", libraryName: "pixiv", imageId: p.id, unavailable: null, matches: true, deleted: false }],
  });
  const shown = list.flatMap((w) => {
    const pages = w.pages.map(card);
    if (pages.length < 2) return pages;
    return query.stackSets ? [{ ...pages[0], set: { key: `pixiv:${w.id}`, pages } }] : pages;
  });
  const total = list.reduce((n, w) => n + w.pages.length, 0);
  return { cards: shown, nextCursor: null, total, status };
}

/** 查看器顶栏的标题：作品名；多页时带页码。 */
function pixivImage(imageId: string) {
  const found = findPage(imageId);
  const name = !found ? imageId : found.work.pages.length > 1 ? `${found.work.title}（第 ${found.page + 1} 页，共 ${found.work.pages.length} 页）` : found.work.title;
  const [w, h] = (/(\d+)x(\d+)$/.exec(imageId) ?? ["", "900", "1200"]).slice(1).map(Number);
  return { id: imageId, originalName: name, collectedAt: 0, sourceLinks: [], width: w, height: h, folders: [], note: "", deletedAt: null, rating: null, versions: [], taggingFailure: null };
}

const settings = {
  autostart: false, shortcuts: [], showApproxSource: false, forceSrgb: false, forceSrgbInEffect: false, runLog: false,
  keepSelectionOnSafeMode: false, pinEdgeContrast: false, safeModeScope: "questionable",
  // 详情栏默认收起，与正式程序相同；?inspector=1 时打开（#606 要看空的详情栏）。
  tagDisplay: { style: "bands", high: 0.8, low: 0.4 }, inspectorOpen: new URLSearchParams(location.search).get("inspector") === "1", inspectorWidth: 320, updateChannel: "stable",
};

/** 第六轮：移动文件夹。只改内存里的样本目录（刷新页面就复原），然后像正式后端一样推送 workspace-changed，左栏据此重读目录。 */
let moves = 0;
function moveFolder(libraryId: string, folderId: string, parent: string | null, position: number) {
  const tree = sidebars[libraryId];
  const take = (list: Folder[]): Folder | undefined => {
    const at = list.findIndex((node) => node.id === folderId);
    if (at >= 0) return list.splice(at, 1)[0];
    for (const node of list) { const found = take(node.children); if (found) return found; }
  };
  const find = (list: Folder[], id: string): Folder | undefined => {
    for (const node of list) { const found = node.id === id ? node : find(node.children, id); if (found) return found; }
  };
  const moved = take(tree.folders);
  if (!moved) return null;
  const siblings = parent === null ? tree.folders : find(tree.folders, parent)?.children ?? tree.folders;
  siblings.splice(Math.min(position, siblings.length), 0, moved);
  status.revision = `prototype-${++moves}`;
  void emit("workspace-changed", { ...status });
  return null;
}

const replies: Record<string, Reply> = {
  move_folder: (args) => moveFolder(args.libraryId as string, args.folderId as string, args.parent as string | null, args.position as number),
  app_info: () => ({ productName: "Kinshoko", version: "原型" }),
  open_last_library: () => libraries[0],
  current_library: () => libraries[0],
  registered_libraries: () => registrations,
  workspace_status: () => status,
  workspace_directories: () => ({
    status, registrationOrder: libraries.map((library) => library.id),
    providers: registrations.map((registration) => ({ registration, unassigned: registration.library.id === "L1" ? 37 : 4, descendants: {}, sidebar: sidebars[registration.library.id] })),
  }),
  workspace_sidebar: (args) => sidebars[(args.libraryId as string) ?? "L1"],
  workspace_tag_groups: () => groups,
  shared_tag_groups: () => [],
  workspace_local_tags: (args) => args.ids,
  workspace_candidates: () => [],
  workspace_library_candidates: () => [],
  search_candidates: () => [],
  rating_candidates: () => [],
  // 查找条件照 id 填上标签名，查找框里因此显示真的条件；不做近似展开。
  workspace_resolve: (args) => ({
    conditions: (args.input as { conditions: { negate: boolean; any: { kind: string; id?: string; text?: string }[] }[] }).conditions.map((condition) => ({
      negate: condition.negate,
      any: condition.any.map((term) => term.kind === "tag"
        ? { kind: "tag", tag: groups.flatMap((group) => group.tags).find(({ tag }) => tag.id === term.id)?.tag, similar: [] }
        : { kind: "text", text: term.text ?? "", tags: [], similar: [], ratings: [] }),
    })),
  }),
  safe_mode: () => false,
  set_safe_mode: (args) => args.on,
  shell_settings: () => settings,
  change_setting: () => settings,
  ui_scale: () => 100,
  import_tasks: () => [],
  import_contains_eagle: () => false,
  save_memory: () => ({ importDestination: null, newLibraryParent: null }),
  recovery: () => ({ interrupted: [], orphans: [], discardedStaging: 0 }),
  // ?notices：模型待下载、有新版本，看通知停在哪（#609）。
  tagging_status: () => notices ? { state: "needsDownload", model: "PixAI Tagger v1.0", size: 992_916_002, downloaded: 0, fallback: null, cancelled: false } : ({ state: "idle", model: "PixAI Tagger v1.0", device: "gpu", gpu: null, tagged: 1640, unknown: 0, failed: { count: 0, sample: [] } }),
  capture_history: () => [],
  take_collection_request: () => null,
  reference_groups: () => [],
  // 界面语言（#358）：?lang=en 当作英文系统；改选后像核心一样发 `interface-language`。
  interface_language: () => language.current(),
  interface_language_choice: () => language.choice,
  set_interface_language: (args) => {
    language.choice = String(args.lang);
    const lang = language.current();
    void emit("interface-language", lang);
    return lang;
  },
  subscription_status: () => ({ enabled: true, login: { state: "loggedIn", account: { userId: "1", name: "yuki_sub", explicitAllowed: true, avatar: "" } }, signingIn: false, checking: false, newCount: 0, backoffUntil: null }),
  subscription_list: () => [],
  subscriptions: () => [],
  subscription_mark_seen: () => null,
  subscription_old_images: () => [],
  subscription_collected: () => [],
  subscription_previews: () => [],
  // 作品墙与查看器：真实图片墙读的是这条；scope 里的文件夹 id 是 "pixiv:<去处>"，画师页是 "pixiv:artist:<id>"。
  workspace_browse: (args) => pixivBrowse(args),
  image: (args) => pixivImage(String(args.imageId)),
  catalog_image_tags: () => ({ tags: [], groups: [] }),
  take_open_request: () => null,
  double_click: () => null,
  plan_legacy_names: () => ({ plan: { libraries: [], entries: [], groups: [] }, libraries: registrations }),
  update_status: () => (notices ? { state: "available", version: "1.2.0" } : { state: "upToDate" }),
  backup_status: () => ({ plan: { target: null, selection: { kind: "all" }, lastSuccess: null, lastSnapshot: null, lastFailure: null, due: false }, running: null, lastReport: null }),
  log_timing: () => null,
  log_frontend: () => null,
  runtime_status: () => null,
};

/** 没登记的命令：记下名字，原型启动后在控制台里能看到还缺哪些。 */
export const missing = new Set<string>();

export function installBackend() {
  mockWindows("main");
  mockConvertFileSrc("windows");
  mockIPC(async (command, args) => {
    const name = command.replace(/^plugin:[^|]+\|/, "");
    const reply = replies[name];
    if (reply) return reply((args ?? {}) as Args);
    // 窗口、事件等插件命令：原型里没有原生窗口，一律当作“没有、没变化”。
    if (command.startsWith("plugin:") && !command.startsWith("plugin:library|") && !command.startsWith("plugin:desktop|")) {
      if (/is_|has_/.test(name)) return false;
      if (name === "scale_factor") return window.devicePixelRatio;
      return null;
    }
    if (!missing.has(command)) { missing.add(command); console.warn("[prototype] no reply for", command, args); }
    throw { code: "prototype" };
  }, { shouldMockEvents: true });
  // 缩略图走开发服务器的色块样张。
  (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (path: string, protocol?: string) => string } }).__TAURI_INTERNALS__.convertFileSrc = () => "/__thumb/";
  swatches();
}

/**
 * 缩略图与查看器的图：地址里带 p<编号>-<宽>x<高> 的一律换成按编号生成的色块（data: SVG），
 * 原型打包成一个 HTML 后也不依赖服务器。不放任何真实图片。
 */
function swatches() {
  const cache = new Map<string, string>();
  const art = (url: string) => {
    const match = /p(\d+)-(\d+)x(\d+)/.exec(url);
    if (!match || !url.startsWith("/__thumb/")) return url;
    const key = match[0];
    const hit = cache.get(key);
    if (hit) return hit;
    const [n, w, h] = match.slice(1).map(Number);
    const hue = (n * 47) % 360;
    const light = 40 + ((n * 29) % 38);
    const chroma = n % 7 === 0 ? 0.01 : 0.04 + ((n * 13) % 9) / 100;
    const from = `oklch(${light}% ${chroma} ${hue})`;
    const to = `oklch(${Math.max(20, light - 24)}% ${chroma * 0.8} ${(hue + 28) % 360})`;
    const spot = `oklch(${Math.min(94, light + 26)}% ${chroma * 0.6} ${(hue + 340) % 360})`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient><radialGradient id="s" cx="${0.25 + (n % 4) * 0.17}" cy="${0.22 + (n % 3) * 0.2}" r="0.55"><stop offset="0" stop-color="${spot}" stop-opacity="0.85"/><stop offset="1" stop-color="${spot}" stop-opacity="0"/></radialGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><rect width="${w}" height="${h}" fill="url(#s)"/></svg>`;
    const data = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    cache.set(key, data);
    return data;
  };
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...src,
    set(value: string) {
      src.set!.call(this, art(String(value)));
    },
  });
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name: string, value: string) {
    if (this instanceof HTMLImageElement && name === "src") value = art(String(value));
    return setAttribute.call(this, name, value);
  };
}
