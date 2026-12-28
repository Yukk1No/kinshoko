// 恢复对话框与打开 Kinshoko 文件的测试共用的备份文件内容。
import type { BackupPackageView } from "../bindings/BackupPackageView";
import type { NameRequest } from "../bindings/NameRequest";
import type { PlannedName } from "../bindings/PlannedName";

const at = { unixMs: 1_796_795_262_698, offsetMinutes: 480 };
export const view = (change: Partial<BackupPackageView> = {}): BackupPackageView => ({
  path: "E:/备份.ksk",
  preview: {
    packageId: "p1",
    snapshot: {
      id: "s1",
      createdAt: at,
      libraries: [
        { id: "A", name: "场景参考" },
        { id: "B", name: "练习" },
      ],
      groups: [{ id: "g1", name: "雨景" }],
      skipped: [],
    },
    groupLibraries: [{ group: "g1", libraries: ["B"], createdAt: at.unixMs }],
    settings: true,
    skippedSections: [],
  },
  copies: { libraries: [], groups: [], waiting: [] },
  settingsDefault: true,
  ...change,
});

/**
 * `plan_restore_names` 的假回答，照核心的规则：默认名“X（恢复）”，与 `existing` 或排在前面的重名时
 * 序号放进括号里；改过的名字重名时照用并标 `taken`。
 */
export const planNames =
  (existing: string[] = []) =>
  ({ libraries }: { libraries: NameRequest[] }): PlannedName[] => {
    const used = new Set(existing);
    return libraries.map(({ id, name, chosen }) => {
      const mine = chosen?.trim();
      let planned = mine || `${name}（恢复）`;
      const taken = Boolean(mine) && used.has(planned);
      for (let n = 2; !mine && used.has(planned); n++) planned = `${name}（恢复 ${n}）`;
      used.add(planned);
      return { id, name: planned, taken };
    });
  };
