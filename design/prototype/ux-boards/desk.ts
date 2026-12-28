// Synthetic, in-memory replies only. No pin windows. A reload resets all state.
import { emit } from "@tauri-apps/api/event";
import type { GroupMember } from "../../../src/bindings/GroupMember";
import type { MemberState } from "../../../src/bindings/MemberState";
import type { GroupSummary } from "../../../src/bindings/GroupSummary";
import type { ReferenceGroupView } from "../../../src/bindings/ReferenceGroupView";
import type { DeskLists } from "../../../src/bindings/DeskLists";

type ImageMember = Extract<GroupMember, { libraryId: string }>;
const scene = new URLSearchParams(location.search).get("scene") ?? "normal";
const day = 86400000;
const noon = Date.parse("2026-12-28T12:00:00+08:00");
const shapes = [
  [3, 4],
  [4, 3],
  [1, 1],
  [2, 3],
  [16, 9],
  [3, 5],
  [5, 4],
  [3, 4],
  [9, 16],
  [4, 5],
  [1, 1],
  [7, 5],
];
const groups = new Map<string, { name: string; createdAt: number; members: ImageMember[] }>();
const states = new Map<string, MemberState>();
const missing = { kind: "unavailable", reason: { kind: "imageMissing" } } as const;
const offline = { kind: "unavailable", reason: { kind: "libraryMissing", root: "R:\\色彩习作" } } as const;
const sealed = { kind: "available", sealed: true } as const;
const ready = { kind: "available", sealed: false } as const;

function group(
  id: string,
  name: string,
  createdAt: number,
  pictures: number[],
  pinned: number,
  special: Record<number, MemberState> = {},
) {
  const members = pictures.map((n, i): ImageMember => {
    const [w, h] = shapes[(n - 1) % shapes.length];
    const key = id + "-" + (i + 1);
    const state = special[i + 1] ?? ready;
    // Reserve independent image IDs for missing and sealed media, outside the 96 wall samples.
    const sample = n + (state === missing ? 120 : state === sealed ? 240 : 0);
    states.set(key, state);
    return {
      id: key,
      libraryId: state === offline ? "L3" : "L1",
      imageId: "p" + sample + "-" + w * 300 + "x" + h * 300,
      sourceWidth: w * 300,
      sourceHeight: h * 300,
      crop: null,
      placement: { x: 0, y: 0, scale: 1, flipH: false, flipV: false, rotation: 0 },
      addedAt: createdAt + (id === "dawn" && i > 1 ? day : 0),
      ...(i >= pinned
        ? { pinned: false, closedAt: createdAt + (id === "dawn" ? day : 0) + (pictures.length - i) * 1000 }
        : {}),
    };
  });
  groups.set(id, { name, createdAt, members });
}
group("dawn", "雨后的车站与沿海公路｜黄昏逆光人物构图练习", noon - 4 * day, [2, 1, 4, 5, 6, 3], 3, { 6: sealed });
group("late", "", noon - 10 * 60000, [7, 8, 11], 1);
group("early", "", noon - 180 * 60000, [7, 2, 10], 1);
group("still", "水面", noon - day, [2, 7, 4], 0);
group("twin", "水面", noon - 2 * day, [9, 3, 5], 2);
group("fog", "雾港", noon - 47 * day, [1, 2, 3, 7, 4, 5], 2, { 4: offline, 5: missing });
group("lock", "衣纹", noon - 60 * day, [3], 1, { 1: sealed });
group("lost", "旧街", noon - 65 * day, [5], 0, { 1: missing });
group("blank", "留白", noon - 72 * day, [], 0);
if (scene === "empty") groups.clear();
if (scene === "recovery") {
  group("dawn", "雨后的车站与沿海公路｜黄昏逆光人物构图练习", noon - 4 * day, [2, 1, 4, 5, 6, 3], 3, {
    1: offline,
    4: missing,
    6: sealed,
  });
}
if (scene === "crowded")
  group(
    "dawn",
    "雨后的车站与沿海公路｜黄昏逆光人物构图练习",
    noon - 4 * day,
    Array.from({ length: 23 }, (_, i) => i + 1),
    14,
    { 1: offline, 15: missing },
  );
let current = scene === "empty" || scene === "home-error" ? null : "dawn";
const summary = (id: string): GroupSummary => {
  const { name, createdAt, members } = groups.get(id)!;
  return {
    id,
    name,
    createdAt,
    updatedAt: createdAt,
    memberCount: members.length,
    libraryIds: [...new Set(members.map((m) => m.libraryId))],
    problem: null,
  };
};
const list = () => {
  const all = [...groups.keys()].map(summary);
  if (scene === "recovery") {
    all.push({
      id: "broken",
      name: "山城",
      createdAt: 0,
      updatedAt: 0,
      memberCount: 0,
      libraryIds: [],
      problem: { code: "groupInvalid", cause: { code: "notAGroup" } },
    });
  }
  return all;
};
const older = new Set(["fog", "lock", "lost", "blank"]);
function lists(): DeskLists {
  const all = list();
  return {
    onDesk: current,
    favorites: all.filter((g) => g.id === "dawn"),
    recent: all.filter((g) => g.id !== "dawn" && !older.has(g.id)),
    older: all.filter((g) => older.has(g.id)),
  };
}
const changed = async () => {
  await emit("state-changed", { topics: ["reference-groups"] });
  return null;
};
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failed = false;
let undo: { groupId: string; members: ImageMember[] } | null = null;
type Replies = Record<string, (args: Record<string, unknown>) => unknown>;
export function installDesk(replies: Replies) {
  const registrations = replies.registered_libraries;
  const commands = {
    registered_libraries: () => [
      ...(registrations({}) as unknown[]),
      {
        library: { id: "L3", name: "色彩习作", root: offline.reason.root },
        unavailable:
          states.get("fog-4") === offline
            ? { code: "libraryUnavailable", root: offline.reason.root, reason: { code: "libraryNotOpen" } }
            : null,
      },
    ],
    reference_groups: list,
    desk_reference_groups: () => {
      if (scene === "recovery" && !failed) {
        failed = true;
        throw { code: "groupIo", detail: "I/O error" };
      }
      return lists();
    },
    reference_group: async ({ groupId: id }) => {
      if ((scene === "slow" || scene === "late-read") && id === "dawn" && !failed) {
        failed = true;
        await new Promise((resolve) => Object.assign(window, { releaseRead: () => resolve(null) }));
        if (scene === "slow") throw { code: "groupInvalid", cause: { code: "notAGroup" } };
        console.info("[desk] released previous read", id);
      }
      const g = groups.get(id);
      if (!g) throw { code: "unknownGroup" };
      return structuredClone({
        group: { ...g, id, updatedAt: g.createdAt },
        members: g.members.map((m) => ({
          memberId: m.id,
          libraryId: m.libraryId,
          imageId: m.imageId,
          state: states.get(m.id)!,
        })),
      } satisfies ReferenceGroupView);
    },
    new_reference_desk: () => {
      current = null;
      return changed();
    },
    switch_reference_group: ({ groupId }) => {
      if (!groups.has(groupId)) throw { code: "unknownGroup" };
      if ((scene === "switch-error" || scene === "home-error") && !failed) {
        failed = true;
        throw { code: "groupIo", detail: "I/O error" };
      }
      current = groupId;
      older.delete(groupId);
      return changed();
    },
    show_group_member: ({ groupId, memberId }) => {
      const m = groups.get(groupId)!.members.find((m) => m.id === memberId)!;
      if (states.get(memberId)?.kind === "unavailable") throw { code: "unknownImage" };
      delete m.pinned;
      delete m.closedAt;
      return changed();
    },
    repin_all_group_members: async ({ groupId }) => {
      await later(250);
      let opened = 0,
        failed = 0;
      for (const m of groups.get(groupId)!.members) {
        if (m.pinned !== false) continue;
        if (states.get(m.id)?.kind === "unavailable") {
          failed++;
          continue;
        }
        delete m.pinned;
        delete m.closedAt;
        opened++;
      }
      await changed();
      return { opened, failed };
    },
    remove_desk_group_member: async ({ groupId, memberId }) => {
      const g = groups.get(groupId)!;
      undo = { groupId, members: g.members };
      g.members = g.members.filter((m) => m.id !== memberId);
      await changed();
      return "receipt";
    },
    undo_prune_unpinned: ({ token }) => {
      if (undo && token === "receipt") groups.get(undo.groupId)!.members = undo.members;
      undo = null;
      return changed();
    },
    forget_prune_undo: () => {
      undo = null;
      return null;
    },
  } satisfies Record<string, (args: any) => unknown>;
  Object.assign(replies, commands);
  // Restoring access to the removable drive leaves the deleted image unavailable.
  Object.assign(window, {
    reconnectDrive() {
      for (const [id, state] of states) if (state === offline) states.set(id, ready);
    },
  });
  if (scene === "unregistered") {
    const status = { revision: "no-libraries", libraries: [] };
    for (const id of states.keys()) states.set(id, { kind: "unavailable", reason: { kind: "libraryNotRegistered" } });
    Object.assign(replies, {
      open_last_library: () => null,
      current_library: () => null,
      registered_libraries: () => [],
      workspace_status: () => status,
      workspace_browse: () => ({ cards: [], total: 0, nextCursor: null, status }),
      workspace_directories: () => ({ status, registrationOrder: [], providers: [] }),
    });
  }
  for (const [name, fn] of Object.entries(replies)) {
    replies[name] = (args) => {
      if (name in commands && name !== "registered_libraries") console.info("[desk]", name, JSON.stringify(args));
      return fn(args);
    };
  }
}
