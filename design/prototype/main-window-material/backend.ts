// 原型用的假后端：正式程序的界面照常运行，Tauri 命令在这里按命令名回答固定的样本数据。不保存任何东西。
import { emit } from "@tauri-apps/api/event";
import { STATE_CHANGED_EVENT } from "../../../src/ipc/stateEvents";
import type { WorkspaceQuery } from "../../../src/bindings/WorkspaceQuery";
import { colorReplies, importLater, inLibrary, type Sample, swatchColors } from "./colors";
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
let tagging = Number(params.get("tagging") ?? 0);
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

/** `?import=running|finished|failed|moved|sealed`：导入任务停在哪一步，看进度卡、结果卡与要回答的问题。 */
type ImportTask = import("../../../src/bindings/ImportTaskSnapshot").ImportTaskSnapshot;
type ImportItem = import("../../../src/bindings/ImportItem").ImportItem;
const importTask = (state: string | null): ImportTask[] => {
  if (!state) return [];
  const imported: ImportItem[] = Array.from({ length: 6 }, (_, i) => ({ path: `D:\\新图\\${i}.png`, outcome: { kind: "imported", imageId: `p${i + 1}` } }));
  const rest: ImportItem[] = state === "failed" ? [
    { path: "D:\\新图\\草稿-终版.psd", outcome: { kind: "unsupported" } },
    { path: "D:\\新图\\逆光.png", outcome: { kind: "readFailed", reason: { code: "importUndecodable" } } },
  ] : state === "finished" ? [{ path: "D:\\新图\\旧图.png", outcome: { kind: "merged", imageId: "p9" } }] : [];
  const running = state === "running";
  return [{
    taskId: `import-${state}`, destination: { libraryId: "L1", folderId: null }, libraryName: "工作参考", folderName: null,
    progress: { done: running ? 128 : 6, total: running ? 300 : 6 }, finishing: false, warnings: [],
    report: running ? null : { sealedDuplicates: state === "sealed", privateSummary: false, trashDuplicates: false, cancelled: false, fromEagle: state === "moved", eagleMissing: 0, eagleRelocations: state === "moved" ? [{ sourceId: "E1", from: "D:\\素材\\参考.library", to: "E:\\备份\\素材\\参考.library", overlapPercent: 92 }] : [], items: [...imported, ...rest] },
  }];
};
// `?import=tasks`：两个任务、一条警告，看切换和正文。
let importing = params.get("import") === "tasks"
  ? [...importTask("finished"), { ...importTask("running")[0], warnings: [{ code: "importUndecodable" as const }] }]
  : params.get("import") === "backup" ? [] : importTask(params.get("import"));
/** `?import=backup`：从导入菜单选图片，选中的是两份旧备份。`backups=8` 换成八份，看那一列滚动。 */
const backupPaths = params.get("import") === "backup"
  ? Array.from({ length: Number(params.get("backups") ?? 2) }, (_, i) => `D:\\备份\\Kinshoko 备份 ${i + 1}`) : [];
let restoringBackup = false;
const backupDay = (day: number) => ({ id: `s${day}`, createdAt: { unixMs: Date.UTC(2026, 11, day, 2, 30), offsetMinutes: 480 }, libraries: [], groups: [], skipped: [] });

const language = {
  choice: "system",
  current() {
    return this.choice === "system" ? (params.get("lang") === "en" ? "en" : "zh-CN") : this.choice;
  },
};

/** 样张的宽高；编号决定色块的颜色（见 vite.config.ts）。 */
const shapes = [[3, 4], [4, 3], [1, 1], [2, 3], [16, 9], [3, 5], [5, 4], [3, 4], [9, 16], [4, 5], [1, 1], [7, 5]];
const cardOf = (imageId: string, width: number, height: number) => ({
  id: imageId, width, height, adult: false, libraryId: "L1", imageId,
  sources: [{ libraryId: "L1", libraryName: "工作参考", imageId, unavailable: null, matches: true, deleted: false }],
});
let samples: Sample[] = Array.from({ length: 96 }, (_, index) => {
  const [w, h] = shapes[index % shapes.length];
  const width = w * 300, height = h * 300;
  const imageId = `p${index + 1}-${width}x${height}`;
  return { card: cardOf(imageId, width, height), found: swatchColors(index + 1) };
});
/** `catalog=<地址>`：换成一份带真图的样本（见 colors.ts）。 */
export async function loadCatalog() {
  const address = params.get("catalog");
  if (!address) return;
  type Row = { id: string; w: number; h: number; found: Sample["found"]; name?: string; tags?: string[] };
  const rows = (await (await fetch(address)).json()) as Row[];
  samples = rows.map(({ id, w, h, ...rest }) => ({ card: cardOf(id, w, h), ...rest }));
}
const sampleOf = (id: string) => samples.find(({ card }) => card.imageId === id);
/** 有查找条件时结果变少：带真图时按标签找，色块样张只留前面几张。 */
const inPlace = (query: WorkspaceQuery) => {
  const { conditions } = query.conditions;
  if (conditions.length === 0) return inLibrary(samples);
  if (!samples[0].tags) return samples.slice(0, [96, 86, 23, 7][Math.min(conditions.length, 3)]);
  return samples.filter(({ tags = [] }) =>
    conditions.every(({ any, negate }) => any.some((term) => term.kind === "tag" && tags.includes(term.tag.name)) !== negate),
  );
};
const colors = colorReplies(() => inLibrary(samples), inPlace);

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

export const replies: Record<string, Reply> = {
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
    const query = args.query as WorkspaceQuery;
    const painted = colors.browse(query);
    if (painted) return { ...painted, nextCursor: null, status };
    const pool = inPlace(query);
    const total = query.conditions.conditions.length || samples[0].tags ? pool.length : 1640;
    return { cards: pool.map(({ card }) => card), nextCursor: null, total, status };
  },
  ...(colors.replies as unknown as Record<string, Reply>),
  workspace_card: (args) => sampleOf(args.imageId as string)?.card ?? null,
  workspace_top_tags: () => [],
  selection_overview: () => ({ tags: [], folders: [], ratings: [] }),
  image: (args) => {
    const id = args.imageId as string;
    const sample = sampleOf(id);
    return {
      id, originalName: sample?.name ?? "参考图", collectedAt: 1756571097667, sourceLinks: [],
      versions: { previous: null, newer: [] }, taggingFailure: null,
      width: sample?.card.width ?? 100, height: sample?.card.height ?? 100,
      folders: [{ id: "F1", name: "人物" }], note: { manual: null, sources: [] }, deletedAt: null,
      rating: { imageId: id, suggested: "general", manual: null, effective: "general" },
    };
  },
  catalog_image_tags: (args) => ({
    image: {
      imageId: args.imageId, rejected: [],
      tags: (sampleOf(args.imageId as string)?.tags ?? []).map((name) => ({
        tag: { id: `demo-${name}`, namespace: "general", name, untranslated: false, hasExternal: false }, origins: [],
      })),
    },
    identities: [],
  }),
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
  import_tasks: () => importing,
  dismiss_import: () => { importing = []; return null; },
  cancel_import: () => null,
  copy_reference_image: () => null,
  workspace_edit_sources: () => [],
  workspace_selection_mutate: () => ({ handle: "undo", count: 1 }),
  import_contains_eagle: () => false,
  pick_files: () => backupPaths,
  pick_folder: () => "D:\\恢复",
  import_backups: () => backupPaths,
  open_package: () => { throw { code: "notAKinshokoFile" }; },
  backup_source_snapshots: () => ({ snapshots: [30, 23, 16].map(backupDay), unreadable: [] }),
  restore_backup_source: () => { restoringBackup = true; void emit("backup-status", replies.backup_status({})); return new Promise(() => {}); },
  save_memory: () => ({ importDestination: null, newLibraryParent: null }),
  recovery: () => ({ interrupted: [], orphans: [], discardedStaging: 0 }),
  // ?notices：模型待下载、有新版本，看通知停在哪（#609）。
  // ?tagging=300：正在自动加标签，还剩这么多张；加 &cpu 是没有用显卡、数清了张数的一轮（整理颜色见 colors.ts 的 pending）。
  tagging_status: () => tagging && params.has("cpu") ? { state: "running", model: "PixAI Tagger v1.0", device: "cpu", gpu: null, tagged: 58 - tagging, done: 58 - tagging, remaining: tagging, feedback: { revision: 100 - tagging, wave: { id: "cpu", inputOpen: false, tagged: 58 - tagging, progress: 1 - tagging / 58 }, last: null } } : tagging ? { state: "running", model: "PixAI Tagger v1.0", device: "directMl", gpu: "RX 6500 XT", tagged: 1640, done: 128, remaining: tagging } : notices ? { state: "needsDownload", model: "PixAI Tagger v1.0", size: 992_916_002, downloaded: 0, fallback: null, cancelled: false } : ({ state: "idle", model: "PixAI Tagger v1.0", device: "gpu", gpu: null, tagged: 1640, unknown: 0, failed: { count: 0, sample: [] } }),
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
  subscription_status: () => ({ enabled: true, login: { state: "loggedOut" }, signingIn: false, checking: false, newCount: 0, backoffUntil: null }),
  take_open_request: () => null,
  take_opened_files: () => [],
  convert_eagle_smart_folders: () => [],
  double_click: () => null,
  plan_legacy_names: () => ({ plan: { libraries: [], entries: [], groups: [] }, libraries: registrations }),
  update_status: () => (notices ? { state: "available", version: "1.2.0" } : { state: "upToDate" }),
  backup_status: () => ({ plan: { target: null, selection: { kind: "all" }, lastSuccess: null, lastSnapshot: null, lastFailure: null, due: false }, running: null, lastReport: null, restoring: restoringBackup ? { doneBytes: 1_240_000_000, totalBytes: 3_900_000_000 } : null }),
  log_timing: () => null,
  log_frontend: () => null,
  runtime_status: () => null,
};

/** 没登记的命令：记下名字，原型启动后在控制台里能看到还缺哪些。 */
export const missing = new Set<string>();

// 录动效用（见 colors.ts 的 `later`）：途中导入一批图，自动标签走到剩几张。
Object.assign(window, {
  importImages() {
    importLater();
    status.revision = `prototype-${++moves}`;
    void emit("workspace-changed", { ...status });
    void emit(STATE_CHANGED_EVENT, { topics: ["workspace"] });
  },
  setImport(state: string | null) {
    importing = importTask(state);
  },
  setTagging(remaining: number) {
    tagging = remaining;
    void emit("tagging-status", replies.tagging_status({}));
  },
});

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
