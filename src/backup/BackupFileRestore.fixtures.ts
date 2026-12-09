// 恢复对话框与打开 Kinshoko 文件的测试共用的备份文件内容。
import type { BackupPackageView } from "../bindings/BackupPackageView";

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
    groupLibraries: [{ group: "g1", libraries: ["B"] }],
    settings: true,
    skippedSections: [],
  },
  copies: { libraries: [], groups: [] },
  settingsDefault: true,
  ...change,
});
