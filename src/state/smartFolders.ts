import type { FolderNode } from "../bindings/FolderNode";
import type { SmartFolder } from "../bindings/SmartFolder";
import type { SmartFolderCount } from "../bindings/SmartFolderCount";
import { isCursorExpired } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { smartFolderCounts, smartFolders } from "../ipc/smartFolders";
import { isLensChanged } from "../ipc/tagsAndSearch";

/**
 * 智能文件夹在 S7 合入前对画师不可见（docs/design/smart-folders.md 第 9 节）：
 * 侧栏分组、新建与编辑入口、转换报告与导出预览里的说明都挡在这个开关后，挡着时也不读智能文件夹。
 * 测试里用 `vi.mock` 打开。
 */
export const SMART_FOLDERS_VISIBLE = false;

export const smartFolderCountsKey = (libraryId: string, safeMode: boolean, safeGeneration: number, lang: string) =>
  JSON.stringify([libraryId, safeMode, safeGeneration, lang]);

// Only expanded libraries subscribe. Keep fast import and tagging notifications in one read per interval.
export const smartFolderCountsMirror = createBackendMirror<string, SmartFolderCount[]>({
  read: (key) => {
    const [libraryId, safeMode] = JSON.parse(key) as [string, boolean];
    return smartFolderCounts(libraryId, safeMode);
  },
  topics: (key) => {
    const [libraryId] = JSON.parse(key) as [string];
    return ["workspace", "language", "library-safe-mode", `library:${libraryId}`];
  },
  topicThrottleMs: 1000,
  stale: (error) => isCursorExpired(error) || isLensChanged(error),
});

/** 一个图库的智能文件夹（名称、上级、顺序与保存的条件）。只有展开着的图库订阅。 */
export const smartFoldersMirror = createBackendMirror<string, SmartFolder[]>({
  read: (libraryId) => smartFolders(libraryId),
  topics: (libraryId) => ["workspace", `library:${libraryId}`],
  stale: isCursorExpired,
});

/** 写成功后重读这个图库的智能文件夹与张数：改名、移动等写入不一定发出变化事件。 */
export function refreshSmartFolders(libraryId: string) {
  smartFoldersMirror.invalidate(libraryId);
  smartFolderCountsMirror.invalidate();
}

/** 平铺的智能文件夹按上级与顺序排成树，形状与文件夹树相同，挪动的计算可以共用（`folderMove.ts`）。 */
export function smartFolderTree(folders: readonly SmartFolder[], counts?: readonly SmartFolderCount[]): FolderNode[] {
  const count = new Map(counts?.map((c) => [c.id, c.count]));
  const known = new Set(folders.map((f) => f.id));
  const under = (parent: string | null): FolderNode[] =>
    folders
      .filter((f) => (f.parentId !== null && known.has(f.parentId) ? f.parentId : null) === parent)
      .sort((a, b) => a.ord - b.ord)
      .map((f) => ({ id: f.id, name: f.name, count: count.get(f.id) ?? 0, children: under(f.id) }));
  return under(null);
}
