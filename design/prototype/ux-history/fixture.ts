// Only the IPC seam is synthetic. The stock entry mounts App with variant=now.
import { emit } from "@tauri-apps/api/event";
import { replies, missing } from "../main-window-material/backend";
import type { CaptureEntry } from "../../../src/bindings/CaptureEntry";
import type { SaveDestination } from "../../../src/bindings/SaveDestination";
import type { SaveMemory } from "../../../src/bindings/SaveMemory";
const params = new URLSearchParams(location.search);
const scenario = params.get("case");
const origin = new Date().setHours(11, 35, 0, 0);
const dims = [
  [1080, 675],
  [960, 360],
  [650, 790],
  [1080, 540],
  [540, 1040],
  [800, 600],
  [800, 800],
  [900, 450],
  [1080, 675],
  [900, 420],
];
let rows: CaptureEntry[] = dims.map(([width, height], i) => ({
  id: "s" + (i + 1),
  width,
  height,
  createdAt: origin - i * 1200000 - Math.floor(i / 3) * 86400000,
  pinned: i === 1,
  collected: i === 1 ? [{ libraryId: "L1", imageId: "p2" }] : [],
  collectionState: i === 1 ? "collected" : i === 5 ? "unavailable" : "uncollected",
}));
if (scenario === "empty") rows = [];
const directories = replies.workspace_directories({}) as any;
const [a, b] = directories.providers;
const long = "春季绘本封面人物动作与雨后街道的明暗参考第二轮修改";
b.registration.library.name = long;
b.sidebar.folders.push(
  { id: "G3", name: "背景", count: 318, children: [] },
  { id: "G4", name: long + "定稿", count: 18, children: [] },
);
const settings = replies.shell_settings({}) as any;
settings.shortcuts = [{ action: "capture", accelerator: "F1", problem: null }];
let memory: SaveMemory = {
  importDestination: null,
  newLibraryParent: null,
  captureDestination: null,
  subscriptionDestination: null,
  pixivDestination: null,
};
const signal = () => emit("state-changed", { topics: ["capture-history"] });
let failure = "",
  resume: () => void,
  held = scenario === "loading";
const gate = new Promise<void>((resolve) => (resume = resolve));
let lost: CaptureEntry[] = [],
  token = "",
  expiry = 0;
const log: any[] = [];
const controls = {
  log,
  missing,
  fail: (name: string) => (failure = name),
  release: () => {
    held = false;
    resume();
  },
  rows: () => rows,
};
Object.assign(window, { lab: controls });
const err = { code: "message", message: "无法写入图库" };
function take(name: string) {
  if (failure !== name) return false;
  failure = "";
  return true;
}
function remove(ids: string[]) {
  lost = rows.filter((e) => ids.includes(e.id));
  rows = rows.filter((e) => !ids.includes(e.id));
  token = crypto.randomUUID();
  expiry = Date.now() + 8000;
  void signal();
  return { removedIds: lost.map((e) => e.id), count: lost.length, token, expiresAtMs: expiry };
}
const handlers: Record<string, (args: any) => any> = {
  workspace_top_tags: () => [],
  desk_reference_groups: () => ({ onDesk: null, recent: [], favorites: [], older: [] }),
  capture_history: async () => {
    if (held) await gate;
    return structuredClone(rows);
  },
  save_memory: () => memory,
  pin_capture: ({ id }) => {
    rows.find((e) => e.id === id)!.pinned = true;
    void signal();
    return null;
  },
  copy_capture: () => null,
  delete_captures: ({ ids }) => remove(ids),
  clear_uncollected_captures: () => remove(rows.filter((e) => e.collectionState === "uncollected").map((e) => e.id)),
  forget_capture_undo: (args) => {
    if (args.token === token) token = "";
    return null;
  },
  undo_delete_captures: async (args) => {
    if (scenario === "delayed") await new Promise((resolve) => setTimeout(resolve, 480));
    if (args.token !== token || Date.now() >= expiry) throw { code: "captureUndoExpired" };
    token = "";
    rows = [...lost, ...rows].sort((x, y) => y.createdAt - x.createdAt);
    void signal();
    return { restoredIds: lost.map((e) => e.id), clippedIds: [] };
  },
  collect_captures: async ({ ids, destination: explicit, requestId }) => {
    const destination: SaveDestination = explicit ?? memory.captureDestination ?? { libraryId: "L1", folderId: null };
    const { libraryId, folderId } = destination;
    const provider = libraryId === "L1" ? a : b;
    const folder = provider.sidebar.folders.find((f: any) => f.id === folderId);
    if (folderId && !folder) throw Error("unknown fixture folder");
    const partial = take("partial"),
      denied = take("denied");
    if (take("slow")) await new Promise((resolve) => setTimeout(resolve, 950));
    const items = ids.map((captureId: string, i: number) => {
      if (denied || (i === 1 && partial)) return { status: "failed", captureId, error: err };
      const row = rows.find((e) => e.id === captureId)!;
      const existing = row.collected.find((c) => c.libraryId === libraryId);
      const reference = existing ?? { libraryId, imageId: "img-" + captureId };
      if (scenario === "private") return { status: "protected", captureId, placementId: null };
      if (!existing) row.collected.push(reference);
      row.collectionState = "collected";
      return {
        status: existing ? "merged" : "imported",
        captureId,
        reference,
        placementId: "place-" + captureId,
        folders: folder ? [{ id: folderId, name: folder.name }] : [],
      };
    });
    if (explicit && !denied) memory = { ...memory, captureDestination: destination };
    if (!denied) void signal();
    return {
      requestId,
      destination,
      items,
      placeLabelParts: { library: provider.registration.library.name, folders: folder ? [folder.name] : [] },
      warnings: [],
      memory: explicit && !denied ? memory : null,
      privateSummary: scenario === "private",
    };
  },
  move_collected_capture: ({ placementId, destination, requestId }) => {
    const id = placementId.slice(6),
      row = rows.find((e) => e.id === id)!;
    const reference = { libraryId: destination.libraryId, imageId: "img-" + id };
    row.collected = [reference];
    memory = { ...memory, captureDestination: destination };
    void signal();
    return { requestId, actualDestination: destination, reference, warnings: [], memory, status: "moved" };
  },
};
if (scenario === "error") failure = "capture_history";
for (const [name, handler] of Object.entries(handlers))
  replies[name] = async (args) => {
    const entry: any = { name, args };
    log.push(entry);
    try {
      if (take(name))
        throw {
          code: "message",
          message:
            name === "capture_history"
              ? "无法读取截图"
              : name === "undo_delete_captures"
                ? "无法恢复截图"
                : "无法写入图库",
        };
      const result = structuredClone(await handler(args));
      if (name !== "capture_history") entry.result = result;
      return result;
    } catch (e) {
      entry.error = e;
      throw e;
    }
  };
await import("../main-window-material/main");
