// 备份的样本：两个图库，“私人收藏”在移动盘 E: 上。三种情况由 ?case= 选。
type Args = Record<string, unknown>;
type Reply = (args: Args) => unknown;
export type Case = "unplugged" | "never" | "fine";

const work = { id: "L1", name: "工作参考" };
const mine = { id: "L2", name: "私人收藏" };
const fresh = { id: "L3", name: "新图库" };
const day = 86_400_000;
const offsetMinutes = -new Date().getTimezoneOffset();
const today8 = (() => {
  const d = new Date();
  d.setHours(8, 0, 0, 0);
  return d.getTime();
})();
const stamp = (daysAgo: number) => ({ unixMs: today8 - daysAgo * day, offsetMinutes });
const unplugged = {
  code: "libraryUnavailable",
  root: "E:\\私人收藏",
  reason: { code: "io", detail: "系统找不到指定的路径。 (os error 3)" },
};
const snapshot = (daysAgo: number, libraries: { id: string; name: string }[], skipped: { id: string; name: string }[] = []) => ({
  id: `snap-${daysAgo}`,
  createdAt: stamp(daysAgo),
  libraries,
  groups: daysAgo % 2 === 0 ? [{ id: "g1", name: "眼睛参考" }, { id: "g2", name: "手部" }] : [{ id: "g1", name: "眼睛参考" }],
  skipped: skipped.map((library) => ({ library, reason: unplugged })),
});

function history(c: Case) {
  if (c === "unplugged")
    return [
      snapshot(0, [work], [mine]),
      snapshot(1, [work], [mine]),
      snapshot(2, [work], [mine]),
      snapshot(3, [work, mine]),
      snapshot(4, [work, mine]),
      snapshot(5, [work, mine]),
      snapshot(9, [work, mine]),
    ];
  if (c === "never")
    return [snapshot(0, [work, mine], [fresh]), snapshot(1, [work, mine]), snapshot(2, [work, mine]), snapshot(5, [work, mine])];
  return [snapshot(0, [work, mine]), snapshot(1, [work, mine]), snapshot(2, [work, mine]), snapshot(5, [work, mine])];
}

export function backupReplies(c: Case): Record<string, Reply> {
  const list = history(c);
  const libraries = c === "never" ? [work, mine, fresh] : [work, mine];
  const status = {
    plan: {
      target: "G:\\Kinshoko 备份",
      selection: { kind: "all" },
      lastSuccess: stamp(0),
      lastSnapshot: list[0].id,
      lastFailure: null,
      due: false,
    },
    running: null,
    lastReport: null,
    packageExport: null,
  };
  const roots: Record<string, string> = { L1: "D:\\参考\\工作参考", L2: "E:\\私人收藏", L3: "F:\\新图库" };
  return {
    backup_status: () => status,
    registered_libraries: () =>
      libraries.map((l) => ({
        library: { ...l, root: roots[l.id] },
        unavailable: c !== "fine" && l.id === (c === "unplugged" ? "L2" : "L3") ? unplugged : null,
      })),
    backup_preview: () => ({
      scope: { libraries, groups: [{ id: "g1", name: "眼睛参考" }, { id: "g2", name: "手部" }], steps: [], uncovered: [] },
      estimate: {
        totalBytes: 18.4 * 1024 ** 3,
        newBytes: 120 * 1024 ** 2,
        originals: 1996,
        newOriginals: 14,
        unavailable: [],
      },
      targetAvailable: true,
      targetFreeBytes: 600 * 1024 ** 3,
    }),
    backup_snapshots: () => list,
    restore_backup: async (args) => {
      await new Promise((r) => setTimeout(r, 900));
      const s = list.find((x) => x.id === args.snapshotId) ?? list[0];
      return {
        snapshotId: s.id,
        libraries: s.libraries.map((l) => ({
          oldId: l.id,
          library: { id: `${l.id}r`, name: `${l.name}（恢复）`, root: `F:\\恢复\\${l.name}（恢复）` },
        })),
        groups: s.groups.map((g) => ({ oldId: g.id, id: `${g.id}r`, name: g.name, createdAt: 0 })),
        check: {
          originals: { checked: 1284, problems: [] },
          curation: { checked: 3020, problems: [] },
          groups: { checked: s.groups.length, problems: [] },
        },
      };
    },
  };
}
