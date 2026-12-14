import type { SmartFolder } from "../bindings/SmartFolder";
import type { SmartFolderCount } from "../bindings/SmartFolderCount";
import { isCursorExpired } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { smartFolderCounts, smartFolders } from "../ipc/smartFolders";
import { isLensChanged } from "../ipc/tagsAndSearch";

/**
 * 智能文件夹的开关（docs/design/smart-folders.md 第 9 节），S7 起打开。侧栏分组、新建与编辑入口、
 * 转换报告与导出预览里的说明都挂在它上面；关上时界面回到没有智能文件夹的样子，也不读、不转换。
 * 关着的样子由 `src/App.smart-folders.gate.test.tsx` 用 `vi.mock` 守着。
 */
export const SMART_FOLDERS_VISIBLE = true;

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
