// 有状态的假后端：正式界面照常运行，命令在这里按名字回答，改动落到 store。回答的类型取自 src/bindings，不对就编译不过。
import type { GuideActivity } from "../../../src/bindings/GuideActivity";
import type { GuideWorkspace } from "../../../src/bindings/GuideWorkspace";
import type { CommandMap } from "../../../src/bindings/commands";
import type { CommandError } from "../../../src/bindings/CommandError";
import type { FolderNode } from "../../../src/bindings/FolderNode";
import type { ImageDetail } from "../../../src/bindings/ImageDetail";
import type { ImportItem } from "../../../src/bindings/ImportItem";
import type { ImportTaskSnapshot } from "../../../src/bindings/ImportTaskSnapshot";
import type { ReferenceGroup } from "../../../src/bindings/ReferenceGroup";
import type { SaveMemory } from "../../../src/bindings/SaveMemory";
import type { SelectionSummary } from "../../../src/bindings/SelectionSummary";
import type { TagLabel } from "../../../src/bindings/TagLabel";
import type { TaggingSnapshot } from "../../../src/bindings/TaggingSnapshot";
import type { WorkspaceCard } from "../../../src/bindings/WorkspaceCard";
import type { WorkspaceSourceTarget } from "../../../src/bindings/WorkspaceSourceTarget";
import { browse, byColor, folderTree, inScope, matching, spread } from "./find";
import { change, type DiskFile, OLD_LIBRARY, type Picture, type Pin, sampleDisk, STEPS, type Shot, uid, USER, world } from "./store";

type Replies = {
  [K in keyof CommandMap]?: (args: CommandMap[K]["args"]) => CommandMap[K]["reply"] | Promise<CommandMap[K]["reply"]>;
};
/** 桌面那一层要做的事：弹选择窗口、钉图、截图、窗口控件。 */
export type Desk = {
  send: (event: string, payload: unknown) => void;
  pickFiles: () => Promise<string[]>;
  pickFolder: () => Promise<string | null>;
  pinPicture: (picture: Picture, crop: Pin["crop"]) => void;
  pinShot: (shot: Shot) => void;
  startCapture: () => void;
  captureReply: <K extends "frozen_screen" | "capture_ready" | "finish_capture" | "cancel_capture">(
    command: K,
    args: CommandMap[K]["args"],
  ) => Promise<CommandMap[K]["reply"]>;
  menuReply: <K extends "desktop_menu" | "pin_menu_action" | "close_desktop_menu" | "show_pin_notice">(
    command: K,
    args: CommandMap[K]["args"],
  ) => CommandMap[K]["reply"];
  /** 教程要知道画师做了什么。 */
  importing: (busy: boolean) => void;
  imported: (count: number) => void;
  guide: { activity: () => GuideActivity; workspace: (workspace: GuideWorkspace) => void; show: () => void; hide: () => void };
  stageFile: (bytes: Uint8Array, name: string) => Promise<string>;
  takeOpen: () => CommandMap["take_open_request"]["reply"];
};

const refuse = (error: CommandError): never => {
  throw error;
};
export const MODEL = "PixAI Tagger v1.0";
/** 与 crates/kinshoko-core/src/tagging/models/mod.rs 里登记的模型大小一致。 */
export const MODEL_SIZE = 992_916_002;

const guideView = () => {
  const { offer, manual, dismissed, steps } = world.guide;
  const left = STEPS.some((step) => steps[step] === "Pending");
  return { shouldOpen: (offer || manual) && !dismissed && left, dismissed, steps: STEPS.map((step) => ({ step, status: steps[step] })) };
};
let revision = Date.now();
const status = () => ({
  revision: `r${revision}`,
  libraries: world.libraries.map((library) => ({ library, unavailable: null })),
});
const libraryOf = (id: string) => world.libraries.find((one) => one.id === id) ?? refuse({ code: "unknownLibrary" });
const pictureOf = (id: string) => world.pictures.find((one) => one.id === id) ?? refuse({ code: "unknownImage" });
export const diskFile = (path: string): DiskFile | undefined =>
  world.disk.find((file) => file.path === path) ?? sampleDisk.find((file) => file.path === path);
export const filesUnder = (folder: string) =>
  [...world.disk, ...sampleDisk].filter((file) => file.path.startsWith(`${folder}\\`));

const card = (picture: Picture): WorkspaceCard => ({
  id: picture.id, width: picture.w, height: picture.h, adult: false, libraryId: picture.libraryId, imageId: picture.id,
  sources: [{
    libraryId: picture.libraryId, libraryName: libraryOf(picture.libraryId).name, imageId: picture.id,
    unavailable: null, matches: true, deleted: picture.deletedAt !== null,
  }],
});
const label = (name: string): TagLabel => ({ id: `tag-${name}`, namespace: "general", name, untranslated: false, hasExternal: true });
const live = (libraryId?: string) =>
  world.pictures.filter((one) => one.deletedAt === null && (!libraryId || one.libraryId === libraryId));
function tally(pool: Picture[]) {
  const counts = new Map<string, number>();
  for (const one of pool) if (one.tagged) for (const tag of one.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ tag: label(name), count }));
}
function nodes(libraryId: string, parent: string | null): FolderNode[] {
  return world.folders
    .filter((one) => one.libraryId === libraryId && one.parent === parent)
    .map((one) => ({
      id: one.id,
      name: one.name,
      count: live(libraryId).filter((picture) => picture.folders.includes(one.id)).length,
      children: nodes(libraryId, one.id),
    }));
}
const sidebar = (libraryId: string) => ({
  all: live(libraryId).length,
  trash: world.pictures.filter((one) => one.libraryId === libraryId && one.deletedAt !== null).length,
  folders: nodes(libraryId, null),
});
const detail = (picture: Picture): ImageDetail => ({
  id: picture.id, originalName: picture.name, collectedAt: picture.addedAt, sourceLinks: [], width: picture.w, height: picture.h,
  folders: world.folders.filter((one) => picture.folders.includes(one.id)).map(({ id, name }) => ({ id, name })),
  note: { manual: picture.note, sources: [] }, deletedAt: picture.deletedAt,
  rating: { imageId: picture.id, suggested: picture.tagged ? "general" : null, manual: null, effective: picture.tagged ? "general" : null },
  versions: { previous: null, newer: [] }, taggingFailure: null,
});
const imageTags = (picture: Picture) => ({
  imageId: picture.id,
  rejected: [],
  tags: picture.tagged
    ? picture.tags.map((name) => ({ tag: label(name), origins: [{ kind: "source" as const, source: MODEL, score: 0.9 }] }))
    : [],
});

const memory: SaveMemory = {
  importDestination: null, newLibraryParent: null, pixivDestination: null, subscriptionDestination: null, captureDestination: null,
};
const tasks = new Map<string, ImportTaskSnapshot>();
const selections = new Map<string, string[]>();

export function createBackend(desk: Desk) {
  /** 图库内容变了：推送与核心相同的几种事件，界面据此重读。 */
  const libraryChanged = (libraryId: string) => {
    revision += 1;
    desk.send("library-event", { kind: "listStale", libraryId });
    desk.send("workspace-changed", status());
    desk.send("state-changed", { topics: ["workspace", "library-list", "library-images", "vocabulary"] });
  };
  const pinsChanged = () => desk.send("state-changed", { topics: ["reference-groups", "desk", "capture-history"] });

  // 自动标签。替身里下载只走几秒，标签是示例图事先写好的；画师自己的图没有标签可给。
  let taggingTimer: ReturnType<typeof setInterval> | undefined;
  let feedback = 0;
  const untagged = () => live().filter((one) => !one.tagged).length;
  const taggingStatus = (): TaggingSnapshot => {
    const base = { feedback: { revision: feedback, wave: null, last: null } };
    const { state, downloaded } = world.tagging;
    const tagged = live().length - untagged();
    if (state === "needsDownload")
      return { ...base, state, model: MODEL, size: MODEL_SIZE, downloaded, fallback: null, cancelled: false };
    if (state === "downloading") return { ...base, state, model: MODEL, downloaded, total: MODEL_SIZE };
    if (state === "running")
      return { ...base, state, model: MODEL, device: "directMl", gpu: null, tagged, done: tagged, remaining: untagged() };
    return {
      ...base, state: "idle", model: MODEL, device: "directMl", gpu: null, tagged, unknown: 0, failed: { unreadable: 0, crashed: 0 },
    };
  };
  const pushTagging = () => {
    feedback += 1;
    desk.send("tagging-status", taggingStatus());
    desk.send("state-changed", { topics: ["tagging"] });
  };
  function advanceTagging() {
    clearInterval(taggingTimer);
    taggingTimer = undefined;
    const { state } = world.tagging;
    if (state === "needsDownload") return;
    if (state === "idle" && untagged() === 0) return;
    taggingTimer = setInterval(() => {
      const { state, downloaded } = world.tagging;
      if (state === "downloading") {
        const next = Math.min(MODEL_SIZE, downloaded + MODEL_SIZE / 24);
        change((draft) => {
          draft.tagging = next >= MODEL_SIZE ? { state: "running", downloaded: next } : { state, downloaded: next };
        });
        return pushTagging();
      }
      const next = live().find((one) => !one.tagged);
      change((draft) => {
        draft.tagging = { ...draft.tagging, state: next ? "running" : "idle" };
        if (next) draft.pictures = draft.pictures.map((one) => (one.id === next.id ? { ...one, tagged: true } : one));
      });
      pushTagging();
      if (next) libraryChanged(next.libraryId);
      else advanceTagging();
    }, 260);
  }

  function addPictures(libraryId: string, folderId: string | null, files: DiskFile[], sample = false) {
    const items: ImportItem[] = [];
    change((draft) => {
      for (const file of files) {
        const twin = draft.pictures.find((one) => one.libraryId === libraryId && one.from === file.path && one.deletedAt === null);
        if (twin) {
          if (folderId && !twin.folders.includes(folderId))
            draft.pictures = draft.pictures.map((one) => (one === twin ? { ...one, folders: [...one.folders, folderId] } : one));
          items.push({ path: file.path, outcome: { kind: "merged", imageId: twin.id } });
          continue;
        }
        const id = `${uid()}-${file.blob}`;
        draft.pictures = [
          ...draft.pictures,
          {
            id, libraryId, name: file.name, w: file.w, h: file.h, found: file.found, tags: file.tags, tagged: false,
            folders: folderId ? [folderId] : [], addedAt: Date.now() + items.length, deletedAt: null, note: null, from: file.path,
            ...(sample && { sample }),
          },
        ];
        items.push({ path: file.path, outcome: { kind: "imported", imageId: id } });
      }
    });
    return items;
  }

  async function runImport(libraryId: string, folderId: string | null, paths: string[]) {
    const taskId = `task-${uid()}`;
    desk.importing(true);
    const files = paths.flatMap((path) => {
      const file = diskFile(path);
      return file ? [file] : filesUnder(path);
    });
    const folder = world.folders.find((one) => one.id === folderId);
    const task: ImportTaskSnapshot = {
      taskId, destination: { libraryId, folderId }, libraryName: libraryOf(libraryId).name, folderName: folder?.name ?? null,
      progress: { done: 0, total: files.length }, report: null, finishing: false, warnings: [],
    };
    tasks.set(taskId, task);
    const items: ImportItem[] = [];
    const step = async () => {
      for (const file of files) {
        await new Promise((resolve) => setTimeout(resolve, Math.max(25, 420 / files.length)));
        items.push(...addPictures(libraryId, folderId, [file]));
        task.progress = { done: items.length, total: files.length };
        desk.send("library-event", { kind: "taskProgress", libraryId, taskId, progress: task.progress });
      }
      task.report = {
        sealedDuplicates: false, privateSummary: false, trashDuplicates: false, items, cancelled: false, fromEagle: false,
        eagleMissing: 0, eagleRelocations: [],
      };
      // 正式界面先收到这条时，会有一小会儿写着“内容处理结果已保留”，再变成“新增 3 张”（见 REAL-APP.md）。
      // 原型晚一点发，让它直接读到完整的结果。
      const { report } = task;
      setTimeout(() => desk.send("library-event", { kind: "taskFinished", libraryId, taskId, report }), 900);
      libraryChanged(libraryId);
      // 信号在图真的出现以后才到，中间这段仍算“正在导入”。
      setTimeout(() => {
        desk.imported(items.filter((one) => one.outcome.kind === "imported").length);
      }, 300);
      if (world.tagging.state !== "needsDownload") advanceTagging();
    };
    void step();
    return taskId;
  }


  function createLibrary(parent: string, name: string) {
    const library = { id: `L${uid()}`, name, root: `${parent}\\${name}` };
    change((draft) => void (draft.libraries = [...draft.libraries, library]));
    libraryChanged(library.id);
    desk.send("state-changed", { topics: ["writable-library", "workspace", "library-list"] });
    return library;
  }

  const summary = (handle: string): SelectionSummary => {
    const ids = selections.get(handle) ?? [];
    const pool = world.pictures.filter((one) => ids.includes(one.id));
    const libraries = [...new Set(pool.map((one) => one.libraryId))].map((libraryId) => ({
      libraryId, unavailable: false, count: pool.filter((one) => one.libraryId === libraryId).length,
    }));
    return {
      handle, revision: handle, count: pool.length, libraries, soleLibrary: libraries.length === 1 ? libraries[0].libraryId : null,
      hiddenBySafeMode: 0, stackedPages: 0, multiSourceCount: 0,
    };
  };
  const targets = (ids: string[]): WorkspaceSourceTarget[] =>
    ids.map((id) => ({ libraryId: pictureOf(id).libraryId, imageId: id, contentId: id }));

  const setPictures = (ids: string[], edit: (picture: Picture) => Picture) => {
    change((draft) => void (draft.pictures = draft.pictures.map((one) => (ids.includes(one.id) ? edit(one) : one))));
    for (const id of new Set(world.pictures.filter((one) => ids.includes(one.id)).map((one) => one.libraryId))) libraryChanged(id);
  };
  const applyEdits = (ids: string[], edits: CommandMap["edit"]["args"]["edits"]) =>
    setPictures(ids, (picture) =>
      edits.reduce((one, edit): Picture => {
        if (edit.kind === "addToFolder") return { ...one, folders: [...new Set([...one.folders, edit.folderId])] };
        if (edit.kind === "removeFromFolder") return { ...one, folders: one.folders.filter((id) => id !== edit.folderId) };
        if (edit.kind === "setNote") return { ...one, note: edit.text };
        if (edit.kind === "revertNote") return { ...one, note: null };
        if (edit.kind === "delete") return { ...one, deletedAt: Date.now() };
        if (edit.kind === "restore") return { ...one, deletedAt: null };
        return one;
      }, picture),
    );

  const deskGroup = (): ReferenceGroup => ({
    id: "desk", name: "", createdAt: Date.now(), updatedAt: Date.now(),
    members: world.pins.map((pin, layer) => ({
      id: pin.id, sourceWidth: pin.w, sourceHeight: pin.h, crop: pin.crop, opacity: pin.opacity, locked: pin.locked, layer, pinned: true,
      placement: { x: pin.x, y: pin.y, scale: pin.scale, flipH: pin.flipH, flipV: pin.flipV, rotation: pin.rotation },
      ...(pin.kind === "reference" ? { libraryId: pin.libraryId!, imageId: pin.imageId } : { captureFile: pin.imageId }),
    })),
  });
  const palettes = (pool: Picture[]) => ({ ready: pool.length, pending: 0, version: 1 });
  let language: string = world.lang;

  const replies: Replies = {
    // 程序与设置
    app_info: () => ({ productName: "Kinshoko", version: "0.14.0" }),
    shell_settings: () => world.settings,
    read_guide: () => guideView(),
    read_guide_activity: () => desk.guide.activity(),
    report_guide_workspace: ({ workspace }) => (void desk.guide.workspace(workspace), null),
    show_guide: () => (void desk.guide.show(), null),
    hide_guide: () => (void desk.guide.hide(), null),
    update_guide: ({ action }) => {
      change((draft) => {
        const guide = { ...draft.guide, steps: { ...draft.guide.steps } };
        if (action.kind === "complete") guide.steps[action.step] = "Completed";
        else if (action.kind === "skip") guide.steps[action.step] = guide.steps[action.step] === "Completed" ? "Completed" : "Skipped";
        else if (action.kind === "close") Object.assign(guide, { dismissed: true, offer: false, manual: false });
        else {
          Object.assign(guide, { dismissed: false, manual: true });
          for (const step of STEPS) if (guide.steps[step] === "Skipped") guide.steps[step] = "Pending";
        }
        if (STEPS.every((step) => guide.steps[step] !== "Pending")) guide.offer = false;
        draft.guide = guide;
      });
      desk.send("state-changed", { topics: ["guide"] });
      return guideView();
    },
    change_setting: ({ change: edit }) => {
      change((draft) => {
        const settings = { ...draft.settings };
        if (edit.kind === "tagDisplay") settings.tagDisplay = edit.display;
        else if (edit.kind === "viewerBackground") settings.viewerBackground = edit.background;
        else if (edit.kind === "inspectorWidth") settings.inspectorWidth = edit.width;
        else if (edit.kind === "inspectorOpen") settings.inspectorOpen = edit.open;
        else if (edit.kind === "wallDensity") settings.wallDensity = edit.density;
        else settings[edit.kind] = edit.on;
        draft.settings = settings;
      });
      return world.settings;
    },
    rebind_shortcut: ({ action, accelerator }) => {
      change((draft) => {
        draft.settings = {
          ...draft.settings,
          shortcuts: draft.settings.shortcuts.map((one) => (one.action === action ? { ...one, accelerator: accelerator ?? null } : one)),
        };
      });
      desk.send("state-changed", { topics: ["shortcuts"] });
      return world.settings;
    },
    set_shortcuts_paused: () => world.settings,
    set_run_log: ({ on }) => {
      change((draft) => void (draft.settings = { ...draft.settings, runLog: on }));
      return world.settings;
    },
    clear_run_log: () => null,
    ui_scale: () => 100,
    set_ui_scale: ({ percent }) => percent,
    interface_language: () => language,
    interface_language_choice: () => "system",
    set_interface_language: ({ lang }) => {
      language = lang === "en" ? "en" : "zh-CN";
      desk.send("interface-language", language);
      return language;
    },
    double_click: () => null,
    log_frontend: () => null,
    log_timing: () => null,
    file_drop_ack: () => null,
    safe_mode: () => world.safe,
    set_safe_mode: ({ on }) => {
      change((draft) => void (draft.safe = on));
      desk.send("safe-mode-setting", on);
      for (const { id } of world.libraries) desk.send("library-event", { kind: "safeModeChanged", libraryId: id, on });
      return on;
    },
    set_safe_mode_scope: ({ scope }) => {
      change((draft) => void (draft.settings = { ...draft.settings, safeModeScope: scope }));
      return world.settings;
    },

    // 图库
    current_library: () => world.libraries[0] ?? null,
    registered_libraries: () => status().libraries,
    pictures_folder: () => `${USER}\\Pictures`,
    save_memory: () => memory,
    remember_import_destination: ({ destination }) => {
      memory.importDestination = destination;
      return null;
    },
    remember_new_library_parent: ({ parent }) => {
      memory.newLibraryParent = parent;
      return null;
    },
    create_library: ({ parent, name }) => createLibrary(parent, name),
    create_library_unopened: ({ parent, name }) => createLibrary(parent, name),
    register_library: ({ root }) => {
      if (root !== OLD_LIBRARY || world.libraries.some((one) => one.root === root)) refuse({ code: "notALibrary", path: root });
      const library = createLibrary(root.slice(0, root.lastIndexOf("\\")), root.slice(root.lastIndexOf("\\") + 1));
      addPictures(library.id, null, sampleDisk.filter((file) => file.path.includes("参考图")), false);
      libraryChanged(library.id);
      return library;
    },
    unregister_library: ({ libraryId }) => {
      change((draft) => void (draft.libraries = draft.libraries.filter((one) => one.id !== libraryId)));
      libraryChanged(libraryId);
      return null;
    },
    rename_library: ({ libraryId, name }) => {
      change((draft) => void (draft.libraries = draft.libraries.map((one) => (one.id === libraryId ? { ...one, name } : one))));
      libraryChanged(libraryId);
      return null;
    },
    switch_library: ({ libraryId }) => libraryOf(libraryId),
    recovery: () => ({ interrupted: [], orphans: [], discardedStaging: 0 }),

    // 浏览与查找
    workspace_status: () => status(),
    workspace_directories: () => ({
      status: status(),
      registrationOrder: world.libraries.map((one) => one.id),
      providers: world.libraries.map((library) => ({
        registration: { library, unavailable: null },
        sidebar: sidebar(library.id),
        unassigned: live(library.id).filter((one) => one.folders.length === 0).length,
        descendants: Object.fromEntries(
          world.folders
            .filter((one) => one.libraryId === library.id)
            .map((one) => {
              const tree = folderTree(one.id);
              return [one.id, live(library.id).filter((picture) => picture.folders.some((id) => tree.has(id))).length];
            }),
        ),
      })),
    }),
    workspace_sidebar: ({ libraryId }) => sidebar(libraryId),
    workspace_browse: ({ query }) => {
      const hits = browse(query);
      const pool = query.colors ? matching(query) : hits;
      return { cards: hits.map(card), nextCursor: null, total: hits.length, status: status(), ...(query.colors && { palettes: palettes(pool) }) };
    },
    workspace_card: ({ imageId }) => card(pictureOf(imageId)),
    workspace_top_tags: ({ limit }) => tally(live()).slice(0, limit),
    workspace_resolve: ({ input }) => ({
      conditions: input.conditions.map((condition) => ({
        negate: condition.negate,
        any: condition.any.map((term) => {
          if (term.kind === "tag") return { kind: "tag" as const, tag: label(term.id.replace(/^tag-/, "")), similar: [] };
          if (term.kind === "text") {
            const word = term.text.trim().toLowerCase();
            const tags = tally(live()).map((one) => one.tag).filter((tag) => tag.name.toLowerCase().includes(word));
            return { kind: "text" as const, text: term.text, tags, similar: [], ratings: [] };
          }
          if (term.kind === "folder") return { kind: "folder" as const, id: term.id };
          if (term.kind === "taggingUnfinished") return term;
          return { kind: "text" as const, text: "", tags: [], similar: [], ratings: [] };
        }),
      })),
    }),
    workspace_candidates: ({ text, limit }) =>
      tally(live())
        .filter(({ tag }) => tag.name.includes(text.trim()))
        .slice(0, limit)
        .map((one) => ({ ...one, via: null })),
    workspace_library_candidates: ({ text, limit }) =>
      tally(live()).filter(({ tag }) => tag.name.includes(text.trim())).slice(0, limit).map((one) => ({ ...one, via: null })),
    search_candidates: ({ text, limit }) =>
      tally(live()).filter(({ tag }) => tag.name.includes(text.trim())).slice(0, limit).map((one) => ({ ...one, via: null })),
    rating_candidates: () => [],
    external_suggestions: () => [],
    workspace_tag_groups: () => [],
    shared_tag_groups: () => [],
    tag_groups: () => [],
    vocabulary: () => ({ revision, tags: [], personalApprox: [], safeMode: world.safe }),
    smart_folders: () => [],
    smart_folder_counts: () => [],
    smart_folder_common_tags: () => [],
    convert_eagle_smart_folders: () => [],
    plan_legacy_names: () => ({ plan: { revision: 0, groups: [] }, libraries: [] }),
    inspect_tag_catalog: () => ({ catalog: { revision: 0, tags: [], mappings: [] }, libraries: [] }),
    shared_personal_approx: () => ({ revision: 0, entries: [], conflicts: [] }),
    color_counts: ({ query, filters }) => {
      const pool = matching(query);
      return { counts: filters.map((filter) => byColor(pool, filter).length), palettes: palettes(pool) };
    },
    color_spread: ({ query }) => {
      const pool = matching(query);
      return { ...spread(pool), palettes: palettes(pool) };
    },
    color_preview: ({ query, color, tolerance, limit }) => {
      const pool = matching(query);
      const hits = byColor(pool, { all: [color], any: [], tolerance });
      return { count: hits.length, cards: hits.slice(0, limit).map(card), palettes: palettes(pool) };
    },
    palette_fill_status: () => ({ state: "idle", filled: 0, failed: 0, remaining: 0, version: 1 }),
    palette_fill_start: () => ({ state: "idle", filled: 0, failed: 0, remaining: 0, version: 1 }),
    palette_fill_cancel: () => null,

    // 一张图与选中的几张
    image: ({ imageId }) => detail(pictureOf(imageId)),
    image_set_tags: () => [],
    catalog_image_tags: ({ imageId }) => ({ image: imageTags(pictureOf(imageId)), identities: [] }),
    selection_overview: ({ imageIds }) => {
      const pool = world.pictures.filter((one) => imageIds.includes(one.id));
      return {
        tags: tally(pool).map((one) => ({ ...one, localIds: [one.tag.id] })),
        folders: world.folders
          .map((one) => ({ folderId: one.id, count: pool.filter((picture) => picture.folders.includes(one.id)).length }))
          .filter((one) => one.count > 0),
        ratings: [],
      };
    },
    workspace_select_all: ({ query }) => browse(query).map(card),
    workspace_selection_freeze: ({ query, seed }) => {
      const pool = browse(query).map((one) => one.id);
      const handle = `s${uid()}`;
      selections.set(
        handle,
        seed.kind === "ids"
          ? seed.ids
          : seed.kind === "range"
            ? pool.slice(Math.min(seed.anchor, seed.target), Math.max(seed.anchor, seed.target) + 1)
            : pool,
      );
      return summary(handle);
    },
    workspace_selection_mutate: ({ handle }) => summary(handle),
    workspace_selection_release: ({ handle }) => {
      selections.delete(handle);
      return null;
    },
    workspace_selection_summary: ({ handle, ids }) => {
      const kept = new Set(selections.get(handle));
      return { summary: summary(handle), ids: (ids ?? []).map((id) => kept.has(id)), rows: [] };
    },
    workspace_selection_action_chunk: ({ handle, onChunk }) => {
      onChunk.onmessage?.({ targets: targets(selections.get(handle) ?? []), skipped: 0, next: null });
      return null;
    },
    edit: ({ ids, edits }) => {
      applyEdits(ids, edits);
      return ids.map((id) => detail(pictureOf(id)));
    },
    workspace_edit_sources: ({ targets, edits }) => {
      applyEdits(targets.map((one) => one.imageId), edits);
      return [];
    },
    workspace_selection_delete_preview: ({ handle }) =>
      summary(handle).libraries.map(({ libraryId, count }) => ({
        libraryId, count, sampleIds: (selections.get(handle) ?? []).slice(0, 4), groups: [], token: "ok", error: null,
      })),
    workspace_selection_delete: ({ handle }) => {
      applyEdits(selections.get(handle) ?? [], [{ kind: "delete" }]);
      return [];
    },
    preview_permanent_delete: ({ ids }) => ({ imageIds: ids, groups: [], token: "ok" }),
    permanent_delete: ({ libraryId, ids }) => {
      change((draft) => void (draft.pictures = draft.pictures.filter((one) => !ids.includes(one.id))));
      libraryChanged(libraryId);
      return null;
    },
    edit_tags: () => null,

    // 文件夹
    create_folder: ({ libraryId, name, parent }) => {
      const id = `f${uid()}`;
      change((draft) => void (draft.folders = [...draft.folders, { id, libraryId, name, parent: parent ?? null }]));
      libraryChanged(libraryId);
      return id;
    },
    rename_folder: ({ libraryId, folderId, name }) => {
      change((draft) => void (draft.folders = draft.folders.map((one) => (one.id === folderId ? { ...one, name } : one))));
      libraryChanged(libraryId);
      return null;
    },
    move_folder: ({ libraryId, folderId, parent, position }) => {
      change((draft) => {
        const moved = draft.folders.find((one) => one.id === folderId);
        if (!moved) return;
        const rest = draft.folders.filter((one) => one !== moved);
        const siblings = rest.filter((one) => one.parent === (parent ?? null));
        const before = siblings[position];
        const at = before ? rest.indexOf(before) : rest.length;
        draft.folders = [...rest.slice(0, at), { ...moved, parent: parent ?? null }, ...rest.slice(at)];
      });
      libraryChanged(libraryId);
      return null;
    },
    delete_folder: ({ libraryId, folderId }) => {
      const gone = folderTree(folderId);
      const folders = world.folders
        .filter((one) => gone.has(one.id))
        .map((one, ord) => ({ id: one.id, name: one.name, parentId: one.parent, ord, createdAt: 0 }));
      change((draft) => {
        draft.folders = draft.folders.filter((one) => !gone.has(one.id));
        draft.pictures = draft.pictures.map((one) => ({ ...one, folders: one.folders.filter((id) => !gone.has(id)) }));
      });
      libraryChanged(libraryId);
      return { folders, members: [], decisions: [], eagle: [], smartRoots: [] };
    },
    restore_folder: ({ libraryId, deleted }) => {
      change((draft) => {
        draft.folders = [...draft.folders, ...deleted.folders.map((one) => ({ id: one.id, name: one.name, parent: one.parentId, libraryId }))];
      });
      libraryChanged(libraryId);
      return null;
    },
    workspace_move_to_folder: ({ libraryId, targets, folderId, from }) => {
      const ids = targets.map((one) => one.imageId);
      const before = ids.map((imageId) => ({
        imageId, before: pictureOf(imageId).folders.map((id) => ({ folderId: id, addedAt: null, decided: null })),
      }));
      setPictures(ids, (one) => ({ ...one, folders: [...new Set([...one.folders.filter((id) => id !== from), folderId])] }));
      void libraryId;
      return before;
    },
    workspace_undo_move_to_folder: ({ moves }) => {
      for (const { imageId, before } of moves) setPictures([imageId], (one) => ({ ...one, folders: before.map((place) => place.folderId) }));
      return null;
    },

    // 导入
    pick_files: () => desk.pickFiles(),
    pick_folder: () => desk.pickFolder(),
    import_contains_eagle: () => false,
    import_backups: () => [],
    discover_eagle_libraries: () => [],
    start_import: ({ libraryId, source, destination }) =>
      runImport(destination?.libraryId ?? libraryId, destination?.folderId ?? null, source.paths),
    import_tasks: () => [...tasks.values()],
    cancel_import: () => null,
    dismiss_import: ({ taskId }) => {
      tasks.delete(taskId);
      return null;
    },
    undo_import_batch: ({ libraryId, taskId }) => {
      const ids = (tasks.get(taskId)?.report?.items ?? []).flatMap(({ outcome }) => (outcome.kind === "imported" ? [outcome.imageId] : []));
      change((draft) => void (draft.pictures = draft.pictures.filter((one) => !ids.includes(one.id))));
      tasks.delete(taskId);
      libraryChanged(libraryId);
      return { undoneCount: ids.length, skippedCount: 0, privateSummary: false };
    },
    stage_dropped_image: (body) => desk.stageFile(new Uint8Array((body as unknown as { bytes: ArrayBuffer }).bytes), (body as unknown as { name: string }).name),
    stage_clipboard_import: () => refuse({ code: "clipboardNoImage" }),
    clipboard_has_image: () => false,

    // 钉图与截图
    pin_reference: ({ imageId, crop }) => {
      desk.pinPicture(pictureOf(imageId), crop ?? null);
      pinsChanged();
      return null;
    },
    pin_capture: ({ id }) => {
      const shot = world.shots.find((one) => one.id === id) ?? refuse({ code: "captureUnknown" });
      desk.pinShot(shot);
      pinsChanged();
      return null;
    },
    pin_clipboard: () => refuse({ code: "clipboardNoImage" }),
    start_capture: () => {
      desk.startCapture();
      return null;
    },
    frozen_screen: (args) => desk.captureReply("frozen_screen", args),
    capture_ready: (args) => desk.captureReply("capture_ready", args),
    capture_readout: () => null,
    finish_capture: async (args) => {
      await desk.captureReply("finish_capture", args);
      pinsChanged();
      return null;
    },
    cancel_capture: (args) => desk.captureReply("cancel_capture", args),
    report_capture_references: () => null,
    desktop_menu: (args) => desk.menuReply("desktop_menu", args),
    desktop_menu_shown: () => null,
    close_desktop_menu: (args) => desk.menuReply("close_desktop_menu", args),
    pin_menu_action: async (args) => {
      const notice = desk.menuReply("pin_menu_action", args);
      pinsChanged();
      return notice;
    },
    show_pin_notice: (args) => desk.menuReply("show_pin_notice", args),
    take_collection_request: () => null,
    take_open_request: () => desk.takeOpen(),
    capture_history: () =>
      [...world.shots].reverse().map((shot) => ({
        id: shot.id, width: shot.w, height: shot.h, createdAt: shot.createdAt, collected: shot.collected,
        pinned: world.pins.some((pin) => pin.imageId === shot.id),
        collectionState: shot.collected.length ? ("collected" as const) : ("uncollected" as const),
      })),
    collect_captures: ({ ids, destination, requestId }) => {
      const library = libraryOf(destination?.libraryId ?? world.libraries[0]?.id ?? "");
      const folder = world.folders.find((one) => one.id === destination?.folderId);
      const items = ids.flatMap((id) => {
        const shot = world.shots.find((one) => one.id === id);
        if (!shot) return [];
        const imageId = `${uid()}-${shot.id}`;
        change((draft) => {
          draft.pictures = [
            ...draft.pictures,
            {
              id: imageId, libraryId: library.id, name: "截图.png", w: shot.w, h: shot.h, found: [], tags: [], tagged: false,
              folders: folder ? [folder.id] : [], addedAt: Date.now(), deletedAt: null, note: null, from: `截图\\${shot.id}`,
            },
          ];
          draft.shots = draft.shots.map((one) => (one === shot ? { ...one, collected: [{ libraryId: library.id, imageId }] } : one));
        });
        return [{
          status: "imported" as const, captureId: id, reference: { libraryId: library.id, imageId }, placementId: null,
          folders: folder ? [{ id: folder.id, name: folder.name }] : [],
        }];
      });
      libraryChanged(library.id);
      pinsChanged();
      return {
        requestId, destination: { libraryId: library.id, folderId: folder?.id ?? null },
        placeLabelParts: { library: library.name, folders: folder ? [folder.name] : [] }, items, warnings: [], memory, privateSummary: false,
      };
    },
    copy_capture: () => null,
    copy_reference_image: () => null,
    delete_captures: ({ ids }) => {
      change((draft) => void (draft.shots = draft.shots.filter((one) => !ids.includes(one.id))));
      pinsChanged();
      return { removedIds: ids, count: ids.length, token: null, expiresAtMs: null };
    },
    clear_uncollected_captures: () => {
      const ids = world.shots.filter((one) => !one.collected.length).map((one) => one.id);
      change((draft) => void (draft.shots = draft.shots.filter((one) => !ids.includes(one.id))));
      pinsChanged();
      return { removedIds: ids, count: ids.length, token: null, expiresAtMs: null };
    },
    edge_hide: () => {
      change((draft) => void (draft.pinsHidden = !draft.pinsHidden));
      return null;
    },
    reveal_library: () => null,
    reveal_reference_image: () => null,
    reference_groups: () => [],
    desk_reference_groups: () => ({ onDesk: world.pins.length ? "desk" : null, favorites: [], recent: [], older: [] }),
    reference_group: () => {
      const group = deskGroup();
      return {
        group,
        members: group.members.map((member) => ({
          memberId: member.id, state: { kind: "available" as const, sealed: false },
          ...("imageId" in member ? { libraryId: member.libraryId, imageId: member.imageId } : { captureFile: member.captureFile }),
        })),
      };
    },
    remove_desk_group_member: ({ memberId }) => {
      change((draft) => void (draft.pins = draft.pins.filter((one) => one.id !== memberId)));
      pinsChanged();
      return null;
    },
    show_group_member: () => null,
    preview_desk_layout: () => null,

    // 自动标签
    tagging_status: () => taggingStatus(),
    tagging_models: () => ({
      model: MODEL, selected: "directMl",
      options: [{ device: "directMl", vramNeed: 0, ramNeed: 0, size: MODEL_SIZE, downloaded: world.tagging.state !== "needsDownload" }],
    }),
    tagging_download: () => {
      change((draft) => void (draft.tagging = { state: "downloading", downloaded: 0 }));
      pushTagging();
      advanceTagging();
      return null;
    },
    tagging_cancel_download: () => {
      change((draft) => void (draft.tagging = { state: "needsDownload", downloaded: 0 }));
      clearInterval(taggingTimer);
      pushTagging();
      return null;
    },
    tagging_pause: () => null,
    tagging_resume: () => null,
    tagging_retry_failed: () => null,

    // 其余页面读一次就够的
    runtime_status: () => null as never,
    subscription_status: () => ({
      enabled: false, login: { state: "loggedOut" }, signingIn: false, checking: false, newCount: 0, backoffUntil: null,
    }),
    backup_status: () => ({
      plan: { target: null, selection: { kind: "all" } as never, lastSuccess: null, lastSnapshot: null, lastFailure: null, due: false },
      running: null, lastReport: null, packageExport: null, restoring: null, unregistered: [],
    }),
    update_status: () => ({ state: "upToDate" }),
  };
  // 不在命令表里、但界面启动时会问的两条。
  const extra: Record<string, (args: never) => unknown> = {
    open_last_library: () => world.libraries[0] ?? null,
    take_opened_files: () => [],
  };
  advanceTagging();

  return {
    replies: { ...extra, ...replies } as Record<string, (args: unknown) => unknown>,
    createLibrary,
    pinsChanged,
    settingsChanged: () => desk.send("state-changed", { topics: ["settings-restored"] }),
    download: () => void replies.tagging_download!({}),
  };
}
export const scopeAll = () => inScope({ kind: "all" });
