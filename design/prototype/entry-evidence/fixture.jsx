import { installBackend, replies, missing } from "../main-window-material/backend";
import { emit } from "@tauri-apps/api/event";
import { createRoot } from "react-dom/client";
const query = new URLSearchParams(location.search);
Object.assign(document.documentElement.dataset, { view: "main", variant: "now", theme: query.get("theme") || "light" });
const rows = [],
  paths = ["A.png", "B.png", "C.png", "D.png"].map((x) => "D:\\素材\\" + x);
const sample = replies.workspace_browse({ query: {} }).cards.slice(0, 4);
let photos = [],
  task = 0,
  receipt = null;
function add(root, name) {
  const library = { id: "L" + (rows.length + 1), name, root };
  rows.push({ library, unavailable: null });
  return library;
}
const current = () => rows.at(-1)?.library ?? null;
const status = () => ({ revision: String(rows.length), libraries: rows });
const sidebar = () => ({ all: photos.length, trash: 0, folders: [] });
const api = (window.demo = {
  missing,
  calls: [],
  folder: "D:\\素材",
  fail: false,
  existing: false,
  async send(kind, extra = {}) {
    const topic = { taskProgress: "task-progress", taskFinished: "task-finished", listStale: "library-list" }[kind];
    if (extra.progress) receipt = { ...receipt, progress: extra.progress };
    if (extra.report) receipt = { ...receipt, report: extra.report, progress: { done: photos.length, total: 4 } };
    const libraryId = receipt.destination.libraryId;
    await emit("state-changed", { topics: [topic, topic + ":" + libraryId, "library:" + libraryId] });
    await emit("library-event", { kind, libraryId, taskId: "T" + task, ...extra });
  },
  async finish(cancelled) {
    photos = cancelled
      ? []
      : sample.map((c) => ({ ...c, sources: [{ ...c.sources[0], libraryName: current().name }] }));
    await api.send("listStale");
    await api.send("taskFinished", {
      report: {
        cancelled,
        fromEagle: false,
        sealedDuplicates: false,
        privateSummary: false,
        trashDuplicates: false,
        eagleMissing: 0,
        eagleRelocations: [],
        items: photos.map(({ imageId }, i) => ({ path: paths[i], outcome: { kind: "imported", imageId } })),
      },
    });
  },
});
if (query.has("multi")) {
  add("D:\\参考", "参考");
  add("E:\\参考", "参考");
}
Object.assign(replies, {
  open_last_library: current,
  current_library: current,
  registered_libraries: () => rows,
  workspace_status: status,
  workspace_directories: () => ({
    status: status(),
    registrationOrder: rows.map((r) => r.library.id),
    providers: rows.map((registration) => ({
      registration,
      unassigned: photos.length,
      descendants: {},
      sidebar: sidebar(),
    })),
  }),
  workspace_sidebar: sidebar,
  workspace_browse: () => ({ status: status(), cards: photos, total: photos.length, nextCursor: null }),
  smart_folders: () => [],
  smart_folder_counts: () => [],
  workspace_tag_groups: () => [],
  plan_legacy_names: () => ({ plan: { libraries: [], entries: [], groups: [] }, libraries: rows }),
  pictures_folder: () => (query.has("empty") ? null : "C:\\Users\\Demo\\Pictures"),
  pick_folder: () =>
    api.hold
      ? new Promise((resolve) => {
          api.release = resolve;
        })
      : api.folder,
  register_library: ({ root }) => {
    if (!api.existing) throw { code: "libraryUnavailable", root, reason: { code: "notALibrary", path: root } };
    return add(root, "参考");
  },
  create_library: ({ parent, name }) => {
    if (api.fail) throw { code: "notEmpty", path: parent + "\\" + name };
    return add(parent + "\\" + name, name);
  },
  pick_backup_file: () => null,
  pick_share_package_path: () => null,
  clipboard_has_image: () => true,
  stage_clipboard_import: () => paths[0],
  pick_files: () => paths,
  import_backups: () => [],
  import_tasks: () => (receipt ? [receipt] : []),
  start_import: ({ destination }) => {
    if (api.failStart) throw { code: "io", detail: "sample" };
    receipt = {
      destination,
      taskId: "T" + ++task,
      libraryName: rows.find((r) => r.library.id === destination.libraryId).library.name,
      folderName: null,
      finishing: false,
      report: null,
      progress: { done: 0, total: 4 },
      warnings: [],
    };
    return receipt.taskId;
  },
  cancel_import: () => null,
  dismiss_import: () => {
    receipt = null;
    return null;
  },
  remember_import_destination: () => null,
  remember_new_library_parent: () => null,
});
for (const [key, fn] of Object.entries(replies))
  replies[key] = (args) => {
    api.calls.push([key, args]);
    return fn(args);
  };
window.__KINSHOKO_FILE_DROP__ = (_files, request) => emit("kinshoko-file-drop", { request, paths });
installBackend();
// @tauri-apps/api 2.12.1 event.js passes eventId, mocks.js removes by id.
// Translate at the mock boundary so disposed drag listeners stay disposed.
const mock = window.__TAURI_INTERNALS__;
const invoke = mock.invoke;
mock.invoke = (cmd, args, options) =>
  invoke(cmd, cmd === "plugin:event|unlisten" ? { ...args, id: args.eventId } : args, options);
await import("../../../src/styles.css");
const [{ App }, { RuntimeProvider }, { TipProvider }, { followInterfaceLanguage }, { loadWindowText }] =
  await Promise.all([
    import("../../../src/App"),
    import("../../../src/RuntimeSupport"),
    import("../../../src/ui/Tip"),
    import("../../../src/i18n"),
    import("../../../src/i18n/bundles"),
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
