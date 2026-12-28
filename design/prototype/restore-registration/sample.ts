import { emit } from "@tauri-apps/api/event";
import type { BackupStatus } from "../../../src/bindings/BackupStatus";
import type { RestoreReport } from "../../../src/bindings/RestoreReport";
import type { UnregisteredRestore } from "../../../src/bindings/UnregisteredRestore";
import { replies as base } from "../main-window-material/backend";
import { planNames, view } from "../../../src/backup/BackupFileRestore.fixtures";
import type { Scene } from "./Bar";

type Args = Record<string, unknown>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const full = { code: "system", detail: "磁盘空间不足 (os error 112)" } as const;
const stamp = { unixMs: Date.now() - 86_400_000, offsetMinutes: -new Date().getTimezoneOffset() };

const left = (names: string[]): UnregisteredRestore => ({
  restoreId: "r1",
  libraries: names.map((name, i) => ({ id: `n${i}`, name, root: `F:\\恢复\\${name}`, reason: full })),
});

const status: BackupStatus = {
  plan: { target: null, selection: { kind: "all" }, lastSuccess: null, lastSnapshot: null, lastFailure: null, due: false },
  running: null, lastReport: null, packageExport: null, restoring: null, unregistered: [],
};

export function replies(scene: Scene): Record<string, (args: Args) => unknown> {
  let current = scene === "sidebar" || scene === "empty" ? { ...status, unregistered: [left(["场景参考（恢复）", "练习（恢复）"])] } : status;
  let retried = 0;
  // 加入图库列表的：侧栏跟着多出来。
  const directories = () => base.workspace_directories!({}) as {
    status: { revision: string };
    registrationOrder: string[];
    providers: { registration: { library: { id: string; name: string; root: string } } }[];
  };
  const added: { id: string; name: string; root: string }[] = [];
  const add = (libraries: { id: string; name: string; root: string }[]) => {
    added.push(...libraries.map(({ id, name, root }) => ({ id, name, root })));
    const { status } = directories();
    status.revision = `restored-${added.length}`;
    void emit("workspace-changed", scene === "empty" ? own().status : { ...status });
    void emit("state-changed", { topics: ["workspace", "library-list"] });
  };
  const push = (change: Partial<BackupStatus>) => {
    current = { ...current, ...change };
    void emit("backup-status", current);
  };
  const restore = async (names: string[]): Promise<RestoreReport> => {
    const totalBytes = 18.4 * 1024 ** 3;
    for (let i = 0; i <= 10; i++) {
      push({ restoring: { doneBytes: (totalBytes * i) / 10, totalBytes } });
      await wait(120);
    }
    await wait(300);
    if (scene === "fine") add(left(names).libraries);
    const unregistered = scene === "fine" ? null : left(names);
    push({ restoring: null, unregistered: unregistered ? [unregistered] : [] });
    return {
      snapshotId: "s1",
      libraries: names.map((name, i) => ({ oldId: `o${i}`, library: { id: `n${i}`, name, root: `F:\\恢复\\${name}` } })),
      groups: [{ oldId: "g1", id: "g1r", name: "雨景", createdAt: stamp.unixMs }],
      check: {
        originals: { checked: names.length * 356, problems: [] },
        curation: { checked: 3020, problems: [] },
        groups: { checked: 1, problems: [] },
      },
      unregistered,
    };
  };
  const backup = view({ settingsDefault: false });
  // 新电脑：样本里原有的图库都不算，只有后来加入的。
  const own = () => {
    const all = directories();
    const sample = all.providers[1]!;
    const status = {
      ...all.status,
      libraries: added.map((l) => ({ ...sample.registration, library: { ...sample.registration.library, ...l } })),
    };
    return { all, sample, status };
  };
  return {
    ...(scene === "empty" && {
      workspace_status: () => own().status,
      registered_libraries: () => own().status.libraries,
      workspace_browse: (args: Args) => ({
        ...(base.workspace_browse!(args) as object),
        ...(added.length === 0 && { cards: [], total: 0 }),
        status: own().status,
      }),
    }),
    backup_status: () => current,
    workspace_directories: () => {
      const all = directories();
      const sample = all.providers[1]!;
      if (scene === "empty") Object.assign(all, { providers: [], registrationOrder: [] });
      return {
        ...all,
        ...(scene === "empty" && { status: own().status }),
        registrationOrder: [...all.registrationOrder, ...added.map((l) => l.id)],
        providers: [
          ...all.providers,
          ...added.map((library) => ({
            ...sample,
            registration: { ...sample.registration, library: { ...sample.registration.library, ...library } },
          })),
        ],
      };
    },
    backup_preview: () => ({
      scope: { libraries: [], groups: [], steps: [], uncovered: [] },
      estimate: { totalBytes: 0, newBytes: 0, originals: 0, newOriginals: 0, unavailable: [] },
      targetAvailable: false,
      targetFreeBytes: null,
    }),
    pick_folder: () => (scene === "card" && !document.querySelector(".import-report-path") ? "E:\\旧电脑备份" : "F:\\恢复"),
    pick_backup_file: () => "E:\\Kinshoko 备份 2026-12-20.ksk",
    open_package: () => {
      if (scene === "card") throw { code: "notAKinshokoFile" };
      return { kind: "backup", view: { ...backup, path: "E:\\Kinshoko 备份 2026-12-20.ksk", preview: { ...backup.preview, snapshot: { ...backup.preview.snapshot, createdAt: stamp } } } };
    },
    plan_restore_names: (args) => planNames()(args as never),
    restore_backup_file: (args) => {
      const chosen = (args.selection as { libraries: string[] }).libraries;
      return restore(backup.preview.snapshot.libraries.filter((l) => chosen.includes(l.id)).map((l) => `${l.name}（恢复）`));
    },
    import_backups: (args) => args.paths ?? ["E:\\旧电脑备份"],
    import_contains_eagle: () => false,
    backup_source_snapshots: () => ({ snapshots: [{ id: "s1", createdAt: stamp, libraries: [{ id: "A", name: "场景参考" }], groups: [], skipped: [] }], unreadable: [] }),
    restore_backup_source: () => restore(["场景参考（恢复）"]),
    // 第一次重试仍失败，第二次加入成功：两种结果都看得到。
    retry_restore_registration: async () => {
      await wait(500);
      retried += 1;
      if (retried === 1) return current.unregistered[0] ?? null;
      add(current.unregistered.flatMap((r) => r.libraries));
      push({ unregistered: [] });
      return null;
    },
    forget_restore_registration: (args) => {
      push({
        unregistered: current.unregistered
          .map((r) => ({ ...r, libraries: r.libraries.filter((l) => l.id !== args.libraryId) }))
          .filter((r) => r.libraries.length > 0),
      });
      return null;
    },
  };
}
