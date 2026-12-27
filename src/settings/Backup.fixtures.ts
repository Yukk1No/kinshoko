import type { BackupPreview } from "../bindings/BackupPreview";
import type { BackupStatus } from "../bindings/BackupStatus";
import type { SnapshotList } from "../bindings/SnapshotList";
import { fakeBackend, type TypedReplies } from "../test/backend";
import { planNames } from "../backup/BackupFileRestore.fixtures";

export const at = { unixMs: 1_791_158_400_000, offsetMinutes: 480 };

export const empty: BackupStatus = {
  plan: {
    target: null,
    selection: { kind: "all" },
    lastSuccess: null,
    lastSnapshot: null,
    lastFailure: null,
    due: false,
  },
  running: null,
  lastReport: null,
  packageExport: null,
  restoring: null,
  unregistered: [],
};

export const withTarget: BackupStatus = {
  ...empty,
  plan: { ...empty.plan, target: "E:\\备份", lastSuccess: at, lastSnapshot: "20261005-080000-abcdef" },
};

const registrations = [
  { library: { id: "A", name: "主库", root: "D:\\主库" }, unavailable: null },
  { library: { id: "B", name: "旧库", root: "D:\\旧库" }, unavailable: null },
];

export const narrowed: BackupPreview = {
  scope: {
    libraries: [{ id: "A", name: "主库" }],
    groups: [{ id: "g1", name: "眼睛参考" }],
    steps: [{ kind: "linkedGroup", libraryId: "A", groupId: "g1" }],
    uncovered: [{ kind: "library", group: { id: "g1", name: "眼睛参考" }, libraryId: "B", libraryName: "旧库" }],
  },
  estimate: {
    totalBytes: 30 * 1024 * 1024,
    newBytes: 2 * 1024 * 1024,
    originals: 12,
    newOriginals: 1,
    unavailable: [],
  },
  targetAvailable: true,
  targetFreeBytes: null,
};

/** 备份位置里的日期，都读得了。 */
export const listed = (snapshots: SnapshotList["snapshots"]): SnapshotList => ({ snapshots, unreadable: [] });

/** 备份设置的假后端：两个已登记的图库，其余照 `replies`。 */
export const backend = (replies: TypedReplies) =>
  fakeBackend.typed({
    registered_libraries: registrations,
    plan_restore_names: planNames(),
    backup_snapshots: listed([]),
    ...replies,
  });
