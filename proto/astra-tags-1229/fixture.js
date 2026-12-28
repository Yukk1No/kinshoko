// Sample IPC only. The app, all styles and thumbnail generator are the repository's variant=now.
import { replies, missing } from "../../design/prototype/main-window-material/backend";
if (new URLSearchParams(location.search).get("variant") !== "now") throw Error("variant=now required");
const cards = replies.workspace_browse({ query: {} }).cards.slice(0, 24);
const status = replies.workspace_status();
const dirs = replies.workspace_directories();
const rows = [
  ["rim", "逆光", "general", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
  ["art", "千夏", "artist", [1, 2, 3, 4, 11, 12, 13, 14]],
  ["char", "千夏", "character", [1, 2, 3, 5, 15, 16, 17, 18]],
  ["book", "海边车站与夏日黄昏的最后一班电车", "work", [11, 12, 13, 14, 15, 16, 17]],
  ["mist1", "薄雾", "general", [2, 3, 9, 10, 18, 19], "mist"],
  ["mist2", "薄雾", "general", [12, 13, 14, 18, 19, 20], "haze"],
  ["soft", "柔光", "general", [11, 12, 21, 22, 23]],
  ["side", "侧光", "general", [12, 13, 15, 24]],
  ["night", "夜景", "general", [21, 22, 23, 24]],
];
const tags = rows.map(([id, name, namespace, ids, original]) => ({
  tag: { id, name, namespace, hasExternal: false, untranslated: false },
  ids,
  count: ids.length,
  via: null,
  sourceNames: original ? [original] : [],
  libraryNames: ["工作参考"],
}));
const lookup = (id) => tags.find((t) => t.tag.id === id);
const queryFor = (id) => ({ exact: false, conditions: [{ any: [{ kind: "tag", id, dismissed: [] }], negate: false }] });
const saved = [
  {
    id: "S1",
    name: "逆光习作",
    parentId: null,
    folderId: null,
    ord: 0,
    editToken: "v1",
    invalidReferences: [],
    scope: { kind: "library" },
    scopeBase: { kind: "library" },
    query: queryFor("rim"),
  },
];
const folderIds = [11, 12, 13, 14, 15, 16, 17, 18];
const sidebar = { all: 24, trash: 0, folders: [{ id: "F1", name: "车站", count: 8, children: [] }] };
Object.assign(dirs.providers[0], { sidebar, descendants: { F1: 8 }, unassigned: 16 });
Object.assign(dirs.providers[1], { sidebar: { all: 0, trash: 0, folders: [] }, descendants: {}, unassigned: 0 });
const resolve = (input) => ({
  conditions: input.conditions.map(({ any, negate }) => ({
    negate,
    any: any.map((t) => {
      if (t.kind === "tag") return { kind: "tag", tag: lookup(t.id).tag, similar: [] };
      if (t.kind === "text") return { kind: "text", text: t.text, tags: [], similar: [], ratings: [] };
      throw Error("Unhandled term " + t.kind);
    }),
  })),
});
function result(scope, tree) {
  const owner = scope.kind === "smartFolder" ? saved.find((s) => s.id === scope.id) : null;
  const tests = [...(owner ? resolve(owner.query).conditions : []), ...(tree?.conditions ?? [])];
  return cards.filter(
    (_, i) =>
      scope.libraryId !== "L2" &&
      (!(scope.scope?.id === "F1" || owner?.scope.id === "F1") || folderIds.includes(i + 1)) &&
      tests.every((c) => c.any.some((t) => t.kind === "tag" && lookup(t.tag.id).ids.includes(i + 1)) !== c.negate),
  );
}
function save({ folderId, edit }) {
  const old = saved.find((s) => s.id === folderId);
  const id = old?.id ?? "S" + (saved.length + 1);
  const next = {
    id,
    ord: old?.ord ?? saved.length,
    editToken: "v2",
    invalidReferences: [],
    name: edit.name,
    parentId: edit.parent,
    folderId: edit.containingFolderId,
    scope: edit.scope,
    scopeBase: edit.scope,
    query: edit.query,
  };
  if (old) Object.assign(old, next);
  else saved.push(next);
  return old ? null : id;
}
Object.assign(replies, {
  workspace_directories: () => dirs,
  workspace_sidebar: ({ libraryId }) => dirs.providers[libraryId === "L2" ? 1 : 0].sidebar,
  workspace_candidates: ({ text }) => tags.filter((t) => t.tag.name.includes(text)).map(({ ids, ...rest }) => rest),
  workspace_tag_groups: () => [
    {
      id: "light",
      namespace: null,
      name: "光线",
      tags: ["rim", "soft", "side"].map((id) => {
        const { tag, count } = lookup(id);
        return { tag, count };
      }),
    },
  ],
  workspace_resolve: ({ input }) => resolve(input),
  workspace_browse: ({ query: q }) => {
    const list = result(q.scope, q.conditions);
    return { cards: list.slice(0, q.limit), total: list.length, nextCursor: null, status };
  },
  smart_folders: ({ libraryId }) => (libraryId === "L1" ? saved : []),
  smart_folder_counts: ({ libraryId }) =>
    libraryId === "L1" ? saved.map(({ id }) => ({ id, count: result({ kind: "smartFolder", id }).length })) : [],
  smart_folder_common_tags: ({ scope, limit }) =>
    tags
      .map(({ tag }) => {
        const list = result(scope, resolve(queryFor(tag.id)));
        return { tag, count: list.length, cards: list.slice(0, 3) };
      })
      .filter((t) => t.count)
      .sort((a, b) => {
        const top = result(scope).length * 0.8;
        return Number(a.count > top) - Number(b.count > top) || b.count - a.count;
      })
      .slice(0, limit),
  create_smart_folder: save,
  edit_smart_folder: save,
});
const calls = [],
  faults = {},
  gates = {};
window.lab = { calls, faults, saved, missing, release: (key) => gates[key]() };
for (const [key, fn] of Object.entries(replies)) {
  replies[key] = async (args) => {
    const op = key === "workspace_browse" && args.query.limit === 12 ? "preview" : key;
    const fault = faults[op];
    delete faults[op];
    if (
      fault ||
      [
        "preview",
        "workspace_candidates",
        "workspace_resolve",
        "smart_folder_common_tags",
        "create_smart_folder",
        "edit_smart_folder",
      ].includes(op)
    )
      calls.push({ op, args: structuredClone(args), fault });
    if (fault === "fail") throw { code: "message", message: "图库暂时无法访问" };
    if (fault === "hold")
      await new Promise((done) => {
        gates[op] = done;
      });
    return structuredClone(await fn(args));
  };
}
await import("../../design/prototype/main-window-material/main.tsx");
