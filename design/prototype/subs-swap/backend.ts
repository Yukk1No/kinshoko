// 原型用的假后端：正式程序的界面照常运行，Tauri 命令在这里按命令名回答固定的样本数据。不保存任何东西。
import { emit } from "@tauri-apps/api/event";
import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks";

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
const notices = params.has("notices");
const deep = ["c4f", "c4g", "c4h", "ra", "rb", "rc", "rd", "re"].includes(params.get("variant") ?? "") || params.has("deep");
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
    id: imageId, width, height, adult: index % 5 === 2, libraryId: "L1", imageId,
    sources: [{ libraryId: "L1", libraryName: "工作参考", imageId, unavailable: null, matches: true, deleted: false }],
  };
});

/** 订阅页的作品：缩略图地址落到开发服务器的色块。 */
const pixivWorks = Array.from({ length: 60 }, (_, index) => {
  const [w, h] = shapes[(index + 5) % shapes.length];
  const width = w * 300, height = h * 300;
  const id = String(9000 + index);
  const page = { preview: `https://i.pximg.net/px/p${index + 40}-${width}x${height}/a.jpg`, large: `https://i.pximg.net/px/p${index + 40}-${width}x${height}/b.jpg`, sourcePage: 0, original: `https://i.pximg.net/px/p${index + 40}-${width}x${height}/c.png` };
  return { id, kind: "illustration", title: `作品${id}`, artist: { userId: String(index % 7 + 1), name: ["Mika", "灯里", "Rin", "Sora", "Haru", "Yuzu", "Nao"][index % 7] }, tags: ["オリジナル"], explicit: index % 4 === 1, width, height, pageCount: 1, pagesComplete: true, pages: [page], postedAt: 0, bookmarked: false, followed: true, pageUrl: `https://www.pixiv.net/artworks/${id}` };
});

const tag = (id: string, name: string, count: number) => ({ tag: { id, namespace: "general", name, untranslated: false, hasExternal: true }, count });
export const groups = [
  { id: "g-hair", name: "发色", namespace: null, tags: [tag("t1", "蓝发", 86), tag("t2", "银发", 64), tag("t3", "黑发", 211), tag("t4", "金发", 97)] },
  { id: "g-eyes", name: "瞳色", namespace: null, tags: [tag("t5", "蓝瞳", 132), tag("t6", "红瞳", 71), tag("t7", "金瞳", 40)] },
  { id: "g-light", name: "光线", namespace: null, tags: [tag("t8", "逆光", 58), tag("t9", "侧光", 44)] },
  { id: "g-pose", name: "姿势", namespace: null, tags: [tag("t10", "坐姿", 120), tag("t11", "回头", 37)] },
];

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
  // 有查找条件时结果变少：张数随条件个数缩小，图片墙只留前面几张。
  workspace_browse: (args) => {
    const count = ((args.query as { conditions?: { conditions?: unknown[] } }).conditions?.conditions ?? []).length;
    const total = [1640, 86, 23, 7][Math.min(count, 3)];
    return { cards: cards.slice(0, Math.min(total, cards.length)), nextCursor: null, total, status };
  },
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
  safe_mode: () => true,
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
  subscription_status: () => ({ enabled: true, login: { state: "loggedIn", account: { userId: "1", name: "yuki_sub", explicitAllowed: true, avatar: "" } }, signingIn: false, checking: false, newCount: 12, backoffUntil: null }),
  subscriptions: () => [],
  subscription_previews: () => [],
  subscription_old_images: () => [],
  subscription_mark_seen: () => null,
  artist_directory_read: (args) => ({ context: { ownerUserId: "1", safeMode: !!args.safeMode }, revision: 1, rows: [], sync: { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null } }),
  artist_directory_sync: () => ({ complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null }),
  subscription_collected: () => [],
  subscription_browse: () => ({ works: pixivWorks, next: null }),
  subscription_artist_profile: (args) => ({ kind: "fresh", artist: { userId: args.userId, name: null, avatar: null }, bio: null }),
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
}
